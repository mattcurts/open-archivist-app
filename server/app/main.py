from fastapi import FastAPI

from app.routers import collections

app = FastAPI()
app.include_router(collections.router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
