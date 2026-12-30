DO $$
DECLARE
    product_conflict_ids TEXT;
    active_item_conflict_ids TEXT;
BEGIN
    SELECT STRING_AGG(conflict_ids, '; ' ORDER BY conflict_ids)
    INTO product_conflict_ids
    FROM (
        SELECT STRING_AGG(id::TEXT, ', ' ORDER BY id) AS conflict_ids
        FROM products
        GROUP BY LOWER(
            REGEXP_REPLACE(
                REGEXP_REPLACE(name, '^[[:space:]]+|[[:space:]]+$', '', 'g'),
                '[[:space:]]+',
                ' ',
                'g'
            )
        )
        HAVING COUNT(*) > 1
    ) conflicts;

    SELECT STRING_AGG(conflict_ids, '; ' ORDER BY conflict_ids)
    INTO active_item_conflict_ids
    FROM (
        SELECT STRING_AGG(id::TEXT, ', ' ORDER BY id) AS conflict_ids
        FROM shopping_list_items
        WHERE is_purchased = FALSE
        GROUP BY product_id
        HAVING COUNT(*) > 1
    ) conflicts;

    IF product_conflict_ids IS NOT NULL OR active_item_conflict_ids IS NOT NULL THEN
        RAISE EXCEPTION
            'V5 migration blocked. Duplicate normalized product ids [%]; duplicate active shopping item ids [%]. Resolve these records before retrying. No rows were deleted.',
            COALESCE(product_conflict_ids, 'none'),
            COALESCE(active_item_conflict_ids, 'none');
    END IF;
END
$$;

ALTER TABLE products
    ADD COLUMN name_key VARCHAR(1024);

UPDATE products
SET name_key = LOWER(
    REGEXP_REPLACE(
        REGEXP_REPLACE(name, '^[[:space:]]+|[[:space:]]+$', '', 'g'),
        '[[:space:]]+',
        ' ',
        'g'
    )
);

ALTER TABLE products
    ALTER COLUMN name_key SET NOT NULL;

CREATE UNIQUE INDEX uq_products_name_key
    ON products (name_key);

ALTER TABLE shopping_list_items
    ADD COLUMN purchase_id BIGINT;

ALTER TABLE shopping_list_items
    ADD CONSTRAINT fk_shopping_list_items_purchase
        FOREIGN KEY (purchase_id)
        REFERENCES purchases (id)
        ON DELETE RESTRICT;

ALTER TABLE shopping_list_items
    ADD CONSTRAINT uq_shopping_list_items_purchase_id
        UNIQUE (purchase_id);

ALTER TABLE shopping_list_items
    ADD CONSTRAINT chk_shopping_list_items_purchase_state
        CHECK (is_purchased OR purchase_id IS NULL);

CREATE UNIQUE INDEX uq_shopping_list_items_active_product
    ON shopping_list_items (product_id)
    WHERE is_purchased = FALSE;
