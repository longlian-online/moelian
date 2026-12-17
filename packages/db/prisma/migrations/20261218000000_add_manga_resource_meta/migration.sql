SET LOCAL lock_timeout = '10s';

-- CreateTable
CREATE TABLE "MangaResourceMeta" (
    "resource_id" INTEGER NOT NULL,
    "pages_meta" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "MangaResourceMeta_pkey" PRIMARY KEY ("resource_id"),
    CONSTRAINT "MangaResourceMeta_pages_meta_object_check" CHECK (jsonb_typeof("pages_meta") = 'object')
);

-- AddForeignKey
ALTER TABLE "MangaResourceMeta" ADD CONSTRAINT "MangaResourceMeta_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "Resource"("id") ON DELETE CASCADE ON UPDATE CASCADE;
