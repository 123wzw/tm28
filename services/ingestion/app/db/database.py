import json
import asyncio
import logging

from aiokafka import AIOKafkaProducer
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlalchemy import text
import asyncpg

from app.config import settings

logger = logging.getLogger(__name__)


engine = create_async_engine(settings.DATABASE_URL, pool_size=20, max_overflow=10)
async_session = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

_producer: AIOKafkaProducer | None = None


async def get_kafka_producer() -> AIOKafkaProducer:
    global _producer
    if _producer is None:
        _producer = AIOKafkaProducer(
            bootstrap_servers=settings.KAFKA_BOOTSTRAP_SERVERS,
            value_serializer=lambda v: json.dumps(v, ensure_ascii=False).encode("utf-8"),
        )
        await _producer.start()
    return _producer


async def close_kafka_producer():
    global _producer
    if _producer is not None:
        await _producer.stop()
        _producer = None


async def publish_to_kafka(topic: str, data: dict):
    producer = await get_kafka_producer()
    await producer.send_and_wait(topic, data)


async def insert_dataset(dataset_id: str, name: str, source_format: str,
                         geometry_type: str | None, bbox: list | None,
                         row_count: int, file_path: str | None,
                         source_crs: str = "EPSG:4326",
                         target_crs: str = "EPSG:4326",
                         status: str = "processing"):
    async with async_session() as session:
        await session.execute(
            text("""
                INSERT INTO etl.datasets (id, name, source_format, geometry_type, bbox_4326,
                                          row_count, file_path, source_crs, target_crs, status)
                VALUES (:id, :name, :source_format, :geometry_type, :bbox, :row_count,
                        :file_path, :source_crs, :target_crs, :status)
            """),
            {
                "id": dataset_id,
                "name": name,
                "source_format": source_format,
                "geometry_type": geometry_type,
                "bbox": bbox,
                "row_count": row_count,
                "file_path": file_path,
                "source_crs": source_crs,
                "target_crs": target_crs,
                "status": status,
            },
        )
        await session.commit()


async def insert_features_batch(
    dataset_id: str,
    features: list[dict],
    use_gcj02: bool = False,
):
    from shapely.geometry import shape
    from app.transform.crs import wgs84_to_gcj02

    batch = []
    for feat in features:
        geom = feat.get("geometry")
        if not geom:
            continue
        try:
            s = shape(geom)
            wkt_wgs84 = s.wkt

            wkt_gcj02 = None
            if use_gcj02 and s.geom_type == "Point":
                gcj_lng, gcj_lat = wgs84_to_gcj02(s.x, s.y)
                wkt_gcj02 = f"POINT({gcj_lng} {gcj_lat})"

            props = json.dumps(feat.get("properties", {}), ensure_ascii=False)
            batch.append((dataset_id, props, wkt_wgs84, wkt_gcj02))
        except Exception as e:
            logger.warning("Skipping invalid feature: %s", e)
            continue

    if not batch:
        return

    conn = await asyncpg.connect(settings.DATABASE_URL.replace("+asyncpg", ""))
    try:
        await conn.executemany(
            """
            INSERT INTO etl.features (dataset_id, properties, geom_wgs84, geom_gcj02)
            VALUES ($1, $2::jsonb, ST_GeomFromText($3, 4326), ST_GeomFromText($4, 4326))
            """,
            batch,
        )
    finally:
        await conn.close()


async def insert_features(dataset_id: str, features: list[dict],
                          use_gcj02: bool = False):
    await insert_features_batch(dataset_id, features, use_gcj02)


async def get_dataset(dataset_id: str) -> dict | None:
    async with async_session() as session:
        result = await session.execute(
            text("SELECT * FROM etl.datasets WHERE id = :id"),
            {"id": dataset_id},
        )
        row = result.mappings().first()
        return dict(row) if row else None


async def query_features_by_bbox(dataset_id: str, min_lng: float, min_lat: float,
                                  max_lng: float, max_lat: float,
                                  use_gcj02: bool = False,
                                  limit: int = 10000) -> dict:
    geom_col = "geom_gcj02" if use_gcj02 else "geom_wgs84"
    async with async_session() as session:
        result = await session.execute(
            text(f"""
                SELECT id, properties, ST_AsGeoJSON({geom_col}) as geom_json
                FROM etl.features
                WHERE dataset_id = :dataset_id
                  AND {geom_col} && ST_MakeEnvelope(:min_lng, :min_lat, :max_lng, :max_lat, 4326)
                LIMIT :limit
            """),
            {
                "dataset_id": dataset_id,
                "min_lng": min_lng,
                "min_lat": min_lat,
                "max_lng": max_lng,
                "max_lat": max_lat,
                "limit": limit,
            },
        )
        rows = result.mappings().all()

    features = []
    for row in rows:
        import json as _json
        features.append({
            "type": "Feature",
            "geometry": _json.loads(row["geom_json"]),
            "properties": row["properties"],
        })

    return {
        "type": "FeatureCollection",
        "features": features,
        "metadata": {"count": len(features)},
    }


async def update_dataset_status(dataset_id: str, status: str, error_message: str | None = None):
    async with async_session() as session:
        if error_message:
            await session.execute(
                text("UPDATE etl.datasets SET status = :status, row_count = COALESCE(row_count, 0), updated_at = NOW() WHERE id = :id"),
                {"id": dataset_id, "status": f"{status}: {error_message}"},
            )
        else:
            await session.execute(
                text("UPDATE etl.datasets SET status = :status, row_count = COALESCE(row_count, 0), updated_at = NOW() WHERE id = :id"),
                {"id": dataset_id, "status": status},
            )
        await session.commit()


async def update_dataset_row_count(dataset_id: str, row_count: int, bbox: list | None = None):
    async with async_session() as session:
        if bbox:
            await session.execute(
                text("""
                    UPDATE etl.datasets
                    SET row_count = :row_count, bbox_4326 = :bbox::FLOAT[], updated_at = NOW()
                    WHERE id = :id
                """),
                {"id": dataset_id, "row_count": row_count, "bbox": bbox},
            )
        else:
            await session.execute(
                text("""
                    UPDATE etl.datasets
                    SET row_count = :row_count, updated_at = NOW()
                    WHERE id = :id
                """),
                {"id": dataset_id, "row_count": row_count},
            )
        await session.commit()


async def create_spatial_index(dataset_id: str):
    async with async_session() as session:
        await session.execute(
            text(f"""
                CREATE INDEX IF NOT EXISTS idx_features_{dataset_id.replace('-', '_')}_spatial
                ON etl.features USING GIST(geom_wgs84)
                WHERE dataset_id = :dataset_id
            """),
            {"dataset_id": dataset_id},
        )
        await session.commit()
        logger.info("Created spatial index for dataset %s", dataset_id)
