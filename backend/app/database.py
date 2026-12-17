"""MongoDB connection and index initialization for ClauseScan."""

import os
from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase

MONGODB_URL = os.getenv("MONGODB_URL", "mongodb://localhost:27017")
DATABASE_NAME = os.getenv("DATABASE_NAME", "clausescan")

client: AsyncIOMotorClient | None = None
db: AsyncIOMotorDatabase | None = None


async def connect_to_mongo() -> None:
    """Connect to MongoDB and ensure required indexes exist."""
    global client, db
    client = AsyncIOMotorClient(MONGODB_URL)
    db = client[DATABASE_NAME]

    # Required indexes from specification
    await db["contracts"].create_index([("risk_level", 1), ("created_at", -1)])
    await db["clause_templates"].create_index([("type", 1), ("category", 1)])


async def close_mongo_connection() -> None:
    """Close the MongoDB client connection."""
    global client
    if client:
        client.close()


def get_database() -> AsyncIOMotorDatabase:
    """Return the active MongoDB database instance."""
    if db is None:
        raise RuntimeError("Database connection has not been initialized.")
    return db