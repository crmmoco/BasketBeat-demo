CREATE TABLE receipt_import_drafts (
    draft_id UUID PRIMARY KEY,
    status VARCHAR(16) NOT NULL,
    suggested_purchase_date DATE,
    purchase_date DATE,
    recognized_lines_json TEXT,
    confirmation_result_json TEXT,
    created_at TIMESTAMP WITH TIME ZONE,
    reviewed_at TIMESTAMP WITH TIME ZONE,
    confirmed_at TIMESTAMP WITH TIME ZONE,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    tombstone_until TIMESTAMP WITH TIME ZONE,
    CONSTRAINT chk_receipt_import_draft_status
        CHECK (status IN ('REVIEW_READY', 'CONFIRMED', 'EXPIRED')),
    CONSTRAINT chk_receipt_import_draft_state
        CHECK (
            (status = 'REVIEW_READY'
                AND recognized_lines_json IS NOT NULL
                AND confirmation_result_json IS NULL
                AND confirmed_at IS NULL
                AND tombstone_until IS NULL)
            OR
            (status = 'CONFIRMED'
                AND recognized_lines_json IS NOT NULL
                AND confirmation_result_json IS NOT NULL
                AND reviewed_at IS NOT NULL
                AND confirmed_at IS NOT NULL
                AND tombstone_until IS NULL)
            OR
            (status = 'EXPIRED'
                AND suggested_purchase_date IS NULL
                AND purchase_date IS NULL
                AND recognized_lines_json IS NULL
                AND confirmation_result_json IS NULL
                AND reviewed_at IS NULL
                AND tombstone_until IS NOT NULL)
        )
);

CREATE INDEX ix_receipt_import_drafts_expiry
    ON receipt_import_drafts (expires_at)
    WHERE status IN ('REVIEW_READY', 'CONFIRMED');

CREATE INDEX ix_receipt_import_drafts_tombstone
    ON receipt_import_drafts (tombstone_until)
    WHERE status = 'EXPIRED';
