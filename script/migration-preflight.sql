DO $$
DECLARE
    legacy_has_data boolean;
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'Tag' AND column_name = 'label'
    ) THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "Tag")' INTO legacy_has_data;
        IF legacy_has_data THEN
            RAISE EXCEPTION 'Legacy Tag data detected. Automatic migration stopped. Follow docs/database-migrations.md to preserve labels and work associations before migration.';
        END IF;
    END IF;
END $$;
