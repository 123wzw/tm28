import os
import shutil
import uuid
import logging
from typing import Optional

from fastapi import APIRouter, UploadFile, File, Form, HTTPException, Query
import asyncio

from app.config import settings
from app.services.ingestion import (
    process_shapefile_streaming,
    stream_csv_features,
    process_geojson,
    process_csv,
    process_shapefile,
    transform_geojson_coordinates,
)
from app.db.database import (
    insert_dataset,
    insert_features_batch,
    get_dataset,
    query_features_by_bbox,
    update_dataset_status,
    update_dataset_row_count,
    create_spatial_index,
    publish_to_kafka,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/ingestion", tags=["ingestion"])

_progress_store: dict[str, dict] = {}


def _make_batch_handler(dataset_id: str, use_gcj02: bool):
    async def _on_batch(features: list[dict], batch_num: int, processed_count: int):
        await insert_features_batch(dataset_id, features, use_gcj02=use_gcj02)

        await update_dataset_row_count(dataset_id, processed_count)

        progress = {
            "dataset_id": dataset_id,
            "batch": batch_num,
            "processed": processed_count,
            "status": "processing",
        }
        _progress_store[dataset_id] = progress
        asyncio.create_task(publish_to_kafka(settings.KAFKA_TOPIC_PROGRESS, progress))

    return _on_batch


def _make_progress_handler(dataset_id: str, total: int):
    def _on_progress(processed: int, total_count: int):
        prog = {
            "dataset_id": dataset_id,
            "processed": processed,
            "total": total_count or total,
            "percent": round(processed / (total_count or total or 1) * 100, 2),
        }
        _progress_store[dataset_id] = {**_progress_store.get(dataset_id, {}), **prog}

    return _on_progress


@router.post("/upload")
async def upload_file(
    file: UploadFile = File(...),
    name: str = Form(...),
    source_crs: str = Form("EPSG:4326"),
    target_crs: str = Form("EPSG:4326"),
    convert_to_gcj02: bool = Form(False),
    batch_size: int = Form(settings.BATCH_SIZE),
):
    dataset_id = str(uuid.uuid4())
    ext = os.path.splitext(file.filename)[1].lower()

    upload_dir = os.path.join(settings.UPLOAD_DIR, dataset_id)
    os.makedirs(upload_dir, exist_ok=True)

    file_path = os.path.join(upload_dir, file.filename)
    file_size = 0

    with open(file_path, "wb") as f:
        CHUNK_SIZE = 1024 * 1024
        while chunk := await file.read(CHUNK_SIZE):
            f.write(chunk)
            file_size += len(chunk)

    logger.info("Upload complete: %s (%.2f MB)", file.filename, file_size / 1024 / 1024)

    try:
        await insert_dataset(
            dataset_id=dataset_id,
            name=name,
            source_format=ext.replace(".", ""),
            geometry_type=None,
            bbox=None,
            row_count=0,
            file_path=file_path,
            source_crs=source_crs,
            target_crs="GCJ-02" if convert_to_gcj02 else target_crs,
            status="processing",
        )

        metadata: dict = {}
        bbox: Optional[list] = None

        if ext in {".geojson", ".json"}:
            result = await process_geojson(file_path, dataset_id)

            if convert_to_gcj02:
                result = transform_geojson_coordinates(result)

            features = result.get("features", [])
            total = len(features)

            for i in range(0, total, batch_size):
                batch = features[i:i + batch_size]
                await insert_features_batch(dataset_id, batch, use_gcj02=convert_to_gcj02)

                processed = min(i + batch_size, total)
                _progress_store[dataset_id] = {
                    "dataset_id": dataset_id,
                    "batch": i // batch_size + 1,
                    "processed": processed,
                    "total": total,
                    "percent": round(processed / total * 100, 2),
                }

            metadata = result.get("metadata", {})
            bbox = result.get("bbox")
            feature_count = metadata.get("feature_count", total)

        elif ext == ".shp":
            on_batch = _make_batch_handler(dataset_id, convert_to_gcj02)
            on_progress = _make_progress_handler(dataset_id, 0)

            def sync_on_batch(batch: list[dict], batch_num: int, processed_count: int):
                asyncio.create_task(on_batch(batch, batch_num, processed_count))

            result = await process_shapefile_streaming(
                upload_dir, dataset_id,
                batch_size=batch_size,
                on_batch=sync_on_batch,
                on_progress=on_progress,
            )
            metadata = result
            bbox = result.get("bbox")
            feature_count = result.get("feature_count", 0)

        elif ext == ".csv":
            on_batch = _make_batch_handler(dataset_id, convert_to_gcj02)

            def sync_on_batch(batch: list[dict], batch_num: int, processed_count: int):
                asyncio.create_task(on_batch(batch, batch_num, processed_count))

            result = await stream_csv_features(
                file_path, dataset_id,
                batch_size=batch_size,
                on_batch=sync_on_batch,
            )
            metadata = result
            bbox = result.get("bbox")
            feature_count = result.get("feature_count", 0)

        else:
            shutil.rmtree(upload_dir, ignore_errors=True)
            raise HTTPException(400, f"Unsupported file format: {ext}")

        await update_dataset_row_count(dataset_id, feature_count, bbox)

        asyncio.create_task(create_spatial_index(dataset_id))

        await update_dataset_status(dataset_id, "validated")

        await publish_to_kafka(settings.KAFKA_TOPIC_VALIDATED, {
            "dataset_id": dataset_id,
            "name": name,
            "feature_count": feature_count,
            "source_format": metadata.get("source_format", ext.replace(".", "")),
            "convert_to_gcj02": convert_to_gcj02,
            "bbox": bbox,
            "geometry_type": metadata.get("geometry_type"),
        })

        _progress_store[dataset_id] = {
            "dataset_id": dataset_id,
            "processed": feature_count,
            "total": feature_count,
            "percent": 100.0,
            "status": "completed",
        }

        return {
            "dataset_id": dataset_id,
            "name": name,
            "feature_count": feature_count,
            "bbox": bbox,
            "status": "validated",
        }

    except ValueError as e:
        await update_dataset_status(dataset_id, "error", str(e))
        _progress_store[dataset_id] = {
            "dataset_id": dataset_id, "status": "error", "error": str(e)
        }
        shutil.rmtree(upload_dir, ignore_errors=True)
        raise HTTPException(400, str(e))
    except Exception as e:
        logger.exception("Processing failed")
        await update_dataset_status(dataset_id, "error", str(e))
        _progress_store[dataset_id] = {
            "dataset_id": dataset_id, "status": "error", "error": str(e)
        }
        shutil.rmtree(upload_dir, ignore_errors=True)
        raise HTTPException(500, f"Processing error: {str(e)}")


@router.post("/upload/shapefile")
async def upload_shapefile(
    files: list[UploadFile] = File(...),
    name: str = Form(...),
    source_crs: str = Form("EPSG:4326"),
    convert_to_gcj02: bool = Form(False),
    batch_size: int = Form(settings.BATCH_SIZE),
):
    dataset_id = str(uuid.uuid4())
    upload_dir = os.path.join(settings.UPLOAD_DIR, dataset_id)
    os.makedirs(upload_dir, exist_ok=True)

    for f in files:
        ext = os.path.splitext(f.filename)[1].lower()
        if ext not in {".shp", ".shx", ".dbf", ".prj", ".cpg"}:
            continue
        fpath = os.path.join(upload_dir, f.filename)
        with open(fpath, "wb") as out:
            while chunk := await f.read(1024 * 1024):
                out.write(chunk)

    try:
        await insert_dataset(
            dataset_id=dataset_id,
            name=name,
            source_format="shapefile",
            geometry_type=None,
            bbox=None,
            row_count=0,
            file_path=upload_dir,
            source_crs=source_crs,
            target_crs="GCJ-02" if convert_to_gcj02 else "EPSG:4326",
            status="processing",
        )

        on_batch = _make_batch_handler(dataset_id, convert_to_gcj02)
        on_progress = _make_progress_handler(dataset_id, 0)

        def sync_on_batch(batch: list[dict], batch_num: int, processed_count: int):
            asyncio.create_task(on_batch(batch, batch_num, processed_count))

        result = await process_shapefile_streaming(
            upload_dir, dataset_id,
            batch_size=batch_size,
            on_batch=sync_on_batch,
            on_progress=on_progress,
        )

        feature_count = result.get("feature_count", 0)
        bbox = result.get("bbox")
        geometry_type = result.get("geometry_type")

        await update_dataset_row_count(dataset_id, feature_count, bbox)
        asyncio.create_task(create_spatial_index(dataset_id))
        await update_dataset_status(dataset_id, "validated")

        await publish_to_kafka(settings.KAFKA_TOPIC_VALIDATED, {
            "dataset_id": dataset_id,
            "name": name,
            "feature_count": feature_count,
            "source_format": "shapefile",
            "convert_to_gcj02": convert_to_gcj02,
            "bbox": bbox,
            "geometry_type": geometry_type,
        })

        return {
            "dataset_id": dataset_id,
            "name": name,
            "feature_count": feature_count,
            "bbox": bbox,
            "status": "validated",
        }
    except Exception as e:
        logger.exception("Shapefile processing failed")
        await update_dataset_status(dataset_id, "error", str(e))
        shutil.rmtree(upload_dir, ignore_errors=True)
        raise HTTPException(500, f"Processing error: {str(e)}")


@router.get("/upload/progress/{dataset_id}")
async def get_upload_progress(dataset_id: str):
    prog = _progress_store.get(dataset_id)
    if not prog:
        ds = await get_dataset(dataset_id)
        if not ds:
            raise HTTPException(404, "Dataset not found")
        return {
            "dataset_id": dataset_id,
            "status": ds.get("status", "unknown"),
            "processed": ds.get("row_count", 0),
            "total": ds.get("row_count", 0),
            "percent": 100.0 if ds.get("status") == "validated" else 0.0,
        }
    return prog


@router.get("/datasets/{dataset_id}")
async def get_dataset_info(dataset_id: str):
    ds = await get_dataset(dataset_id)
    if not ds:
        raise HTTPException(404, "Dataset not found")
    return ds


@router.get("/datasets/{dataset_id}/features")
async def get_features_in_bbox(
    dataset_id: str,
    min_lng: float = Query(...),
    min_lat: float = Query(...),
    max_lng: float = Query(...),
    max_lat: float = Query(...),
    use_gcj02: bool = Query(False),
    limit: int = Query(10000, le=50000),
):
    result = await query_features_by_bbox(
        dataset_id, min_lng, min_lat, max_lng, max_lat, use_gcj02, limit
    )
    return result


@router.post("/datasets/{dataset_id}/export")
async def export_dataset(
    dataset_id: str,
    min_lng: Optional[float] = None,
    min_lat: Optional[float] = None,
    max_lng: Optional[float] = None,
    max_lat: Optional[float] = None,
    use_gcj02: bool = False,
):
    ds = await get_dataset(dataset_id)
    if not ds:
        raise HTTPException(404, "Dataset not found")

    if all(v is not None for v in [min_lng, min_lat, max_lng, max_lat]):
        result = await query_features_by_bbox(
            dataset_id, min_lng, min_lat, max_lng, max_lat, use_gcj02
        )
    else:
        bbox = ds.get("bbox_4326")
        if bbox and len(bbox) == 4:
            result = await query_features_by_bbox(
                dataset_id, bbox[0], bbox[1], bbox[2], bbox[3], use_gcj02
            )
        else:
            result = await query_features_by_bbox(
                dataset_id, -180, -90, 180, 90, use_gcj02
            )

    return result
