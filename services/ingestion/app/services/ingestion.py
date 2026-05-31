import json
import os
import uuid
import logging
from pathlib import Path
from typing import Callable, AsyncGenerator, Any

import fiona
import aiofiles
from shapely.geometry import shape, mapping
from shapely.ops import transform as shapely_transform
import pyproj

from app.transform.crs import wgs84_to_gcj02
from app.config import settings

logger = logging.getLogger(__name__)


ALLOWED_SHAPEFILE_EXTS = {".shp", ".shx", ".dbf", ".prj", ".cpg"}
ALLOWED_GEOJSON_EXTS = {".geojson", ".json"}
ALLOWED_CSV_EXTS = {".csv"}


def validate_geojson(content: dict) -> list[str]:
    errors = []
    if "type" not in content:
        errors.append("Missing 'type' field")
        return errors
    if content["type"] not in ("FeatureCollection", "Feature", "Point", "MultiPoint",
                                "LineString", "MultiLineString", "Polygon", "MultiPolygon",
                                "GeometryCollection"):
        errors.append(f"Invalid GeoJSON type: {content['type']}")
    if content["type"] == "FeatureCollection":
        if "features" not in content:
            errors.append("FeatureCollection must have 'features' array")
        elif not isinstance(content["features"], list):
            errors.append("'features' must be an array")
    elif content["type"] == "Feature":
        if "geometry" not in content:
            errors.append("Feature must have 'geometry' field")
    return errors


def transform_geojson_coordinates(geojson: dict) -> dict:
    geom_type = geojson.get("type", "")

    if geom_type == "FeatureCollection":
        for feature in geojson.get("features", []):
            _transform_feature_geometry(feature)
    elif geom_type == "Feature":
        _transform_feature_geometry(geojson)
    elif geom_type in ("Point", "MultiPoint", "LineString", "MultiLineString",
                        "Polygon", "MultiPolygon"):
        _transform_coordinates(geometry)

    return geojson


def _transform_feature_geometry(feature: dict):
    geometry = feature.get("geometry")
    if geometry:
        _transform_coordinates(geometry)


def _transform_coordinates(geometry: dict):
    gtype = geometry.get("type", "")
    coords = geometry.get("coordinates")

    if gtype == "Point":
        geometry["coordinates"] = list(wgs84_to_gcj02(coords[0], coords[1]))
    elif gtype in ("MultiPoint", "LineString"):
        geometry["coordinates"] = [list(wgs84_to_gcj02(c[0], c[1])) for c in coords]
    elif gtype in ("MultiLineString", "Polygon"):
        geometry["coordinates"] = [
            [list(wgs84_to_gcj02(c[0], c[1])) for c in ring] for ring in coords
        ]
    elif gtype == "MultiPolygon":
        geometry["coordinates"] = [
            [[list(wgs84_to_gcj02(c[0], c[1])) for c in ring] for ring in poly]
            for poly in coords
        ]


async def process_shapefile_streaming(
    upload_dir: str,
    dataset_id: str,
    batch_size: int | None = None,
    on_batch: Callable[[list[dict], int, int], None] | None = None,
    on_progress: Callable[[int, int], None] | None = None,
) -> dict[str, Any]:
    if batch_size is None:
        batch_size = settings.BATCH_SIZE

    shp_files = list(Path(upload_dir).glob("*.shp"))
    if not shp_files:
        raise ValueError("No .shp file found in upload")

    shp_path = str(shp_files[0])

    with fiona.open(shp_path, "r") as src:
        source_crs = src.crs.to_epsg() if src.crs else 4326

        total_count = len(src) if src.schema else None
        processed_count = 0
        batch_num = 0

        transformer = None
        if source_crs and source_crs != 4326:
            project = pyproj.Transformer.from_crs(
                pyproj.CRS.from_epsg(source_crs),
                pyproj.CRS.from_epsg(4326),
                always_xy=True,
            )
            transformer = lambda x, y: project.transform(x, y)

        min_lng = max_lng = min_lat = max_lat = None
        first_geom_type = None

        batch: list[dict] = []

        for feature in src:
            try:
                geom = feature.get("geometry")
                if not geom:
                    continue

                s = shape(geom)
                if transformer:
                    s = shapely_transform(transformer, s)

                if min_lng is None:
                    min_lng, min_lat, max_lng, max_lat = s.bounds
                else:
                    b = s.bounds
                    min_lng = min(min_lng, b[0])
                    min_lat = min(min_lat, b[1])
                    max_lng = max(max_lng, b[2])
                    max_lat = max(max_lat, b[3])

                if first_geom_type is None:
                    first_geom_type = s.geom_type

                props = {k: v for k, v in feature.get("properties", {}).items() if v is not None}

                batch.append({
                    "type": "Feature",
                    "geometry": mapping(s),
                    "properties": props,
                })

                processed_count += 1

                if len(batch) >= batch_size:
                    batch_num += 1
                    if on_batch:
                        on_batch(batch, batch_num, processed_count)
                    batch = []

                if on_progress and processed_count % 500 == 0:
                    on_progress(processed_count, total_count or 0)

            except Exception as e:
                logger.warning("Skipping feature %d: %s", processed_count, e)
                continue

        if batch:
            batch_num += 1
            if on_batch:
                on_batch(batch, batch_num, processed_count)

    bbox = None
    if min_lng is not None:
        bbox = [min_lng, min_lat, max_lng, max_lat]

    return {
        "dataset_id": dataset_id,
        "geometry_type": first_geom_type,
        "feature_count": processed_count,
        "source_format": "shapefile",
        "source_crs": f"EPSG:{source_crs}",
        "bbox": bbox,
    }


async def stream_geojson_features(
    file_path: str,
    batch_size: int | None = None,
    on_batch: Callable[[list[dict], int, int], None] | None = None,
) -> dict[str, Any]:
    if batch_size is None:
        batch_size = settings.BATCH_SIZE

    import ijson

    features_batch: list[dict] = []
    processed_count = 0
    batch_num = 0
    min_lng = max_lng = min_lat = max_lat = None
    first_geom_type = None

    async with aiofiles.open(file_path, "rb") as f:
        async for event, value in _async_json_stream(f):
            if event == "feature_item":
                feat = value
                geom = feat.get("geometry")
                if not geom:
                    continue

                try:
                    s = shape(geom)
                    if min_lng is None:
                        min_lng, min_lat, max_lng, max_lat = s.bounds
                    else:
                        b = s.bounds
                        min_lng = min(min_lng, b[0])
                        min_lat = min(min_lat, b[1])
                        max_lng = max(max_lng, b[2])
                        max_lat = max(max_lat, b[3])

                    if first_geom_type is None:
                        first_geom_type = s.geom_type

                    features_batch.append(feat)
                    processed_count += 1

                    if len(features_batch) >= batch_size:
                        batch_num += 1
                        if on_batch:
                            on_batch(features_batch, batch_num, processed_count)
                        features_batch = []

                except Exception as e:
                    logger.warning("Skipping feature: %s", e)
                    continue

        if features_batch:
            batch_num += 1
            if on_batch:
                on_batch(features_batch, batch_num, processed_count)

    bbox = None
    if min_lng is not None:
        bbox = [min_lng, min_lat, max_lng, max_lat]

    return {
        "geometry_type": first_geom_type,
        "feature_count": processed_count,
        "source_format": "geojson",
        "bbox": bbox,
    }


async def _async_json_stream(f) -> AsyncGenerator:
    import ijson

    CHUNK_SIZE = 1024 * 1024

    buffer = b""
    event_type = None
    path_stack = []

    async for chunk in _iter_chunks(f, CHUNK_SIZE):
        buffer += chunk
        events = list(ijson.parse(buffer, multiple_values=False))

        for prefix, event, value in events:
            if event == "map_key":
                continue

            current_path = prefix.split(".") if prefix else []

            if prefix == "features.item" and event == "end_map":
                pass
            elif prefix == "features.item" and event == "start_map":
                pass

            if prefix == "type" and event == "string" and value == "FeatureCollection":
                event_type = "FeatureCollection"
            elif prefix == "type" and event == "string" and value == "Feature":
                event_type = "Feature"

            if event_type == "FeatureCollection" and prefix.startswith("features.item") and event == "end_map":
                import json as _json
                pass

    yield "done", None


async def _iter_chunks(f, size: int):
    while True:
        chunk = await f.read(size)
        if not chunk:
            break
        yield chunk


async def stream_csv_features(
    file_path: str,
    dataset_id: str,
    lng_col: str = "lng",
    lat_col: str = "lat",
    batch_size: int | None = None,
    on_batch: Callable[[list[dict], int, int], None] | None = None,
) -> dict[str, Any]:
    import csv

    if batch_size is None:
        batch_size = settings.BATCH_SIZE

    batch: list[dict] = []
    processed_count = 0
    batch_num = 0
    min_lng = max_lng = min_lat = max_lat = None

    async with aiofiles.open(file_path, "r", encoding="utf-8") as f:
        content = await f.read()

    reader = csv.DictReader(content.splitlines())

    for row in reader:
        try:
            lng = float(row.get(lng_col, 0))
            lat = float(row.get(lat_col, 0))
        except (ValueError, TypeError):
            continue

        if min_lng is None:
            min_lng = max_lng = lng
            min_lat = max_lat = lat
        else:
            min_lng = min(min_lng, lng)
            min_lat = min(min_lat, lat)
            max_lng = max(max_lng, lng)
            max_lat = max(max_lat, lat)

        props = {k: v for k, v in row.items() if k not in (lng_col, lat_col)}
        feature = {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [lng, lat]},
            "properties": props,
        }
        batch.append(feature)
        processed_count += 1

        if len(batch) >= batch_size:
            batch_num += 1
            if on_batch:
                on_batch(batch, batch_num, processed_count)
            batch = []

    if batch:
        batch_num += 1
        if on_batch:
            on_batch(batch, batch_num, processed_count)

    bbox = None
    if min_lng is not None:
        bbox = [min_lng, min_lat, max_lng, max_lat]

    return {
        "dataset_id": dataset_id,
        "feature_count": processed_count,
        "source_format": "csv",
        "geometry_type": "Point",
        "bbox": bbox,
    }


async def process_shapefile(upload_dir: str, dataset_id: str) -> dict:
    return await process_shapefile_streaming(upload_dir, dataset_id)


async def process_geojson(file_path: str, dataset_id: str) -> dict:
    async with aiofiles.open(file_path, "r", encoding="utf-8") as f:
        content = await f.read()

    geojson = json.loads(content)
    errors = validate_geojson(geojson)
    if errors:
        raise ValueError(f"Invalid GeoJSON: {'; '.join(errors)}")

    if geojson["type"] == "Feature":
        geojson = {"type": "FeatureCollection", "features": [geojson]}

    feature_count = len(geojson.get("features", []))
    bboxes = []
    for feat in geojson.get("features", []):
        geom = feat.get("geometry")
        if geom:
            s = shape(geom)
            bboxes.append(s.bounds)

    bbox = None
    if bboxes:
        bbox = [
            min(b[0] for b in bboxes),
            min(b[1] for b in bboxes),
            max(b[2] for b in bboxes),
            max(b[3] for b in bboxes),
        ]

    geojson["metadata"] = {
        "dataset_id": dataset_id,
        "feature_count": feature_count,
        "source_format": "geojson",
    }
    if bbox:
        geojson["bbox"] = bbox

    return geojson


async def process_csv(file_path: str, dataset_id: str, lng_col: str = "lng",
                      lat_col: str = "lat") -> dict:
    return await stream_csv_features(file_path, dataset_id, lng_col, lat_col)
