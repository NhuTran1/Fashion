CREATE TABLE variant_offers (
    variant_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    code VARCHAR(24) NOT NULL,
    percent INTEGER NOT NULL,
    expires_at DATETIME(3) NOT NULL,
    max_uses INTEGER NOT NULL,
    uses INTEGER NOT NULL DEFAULT 0,
    UNIQUE INDEX variant_offers_code_key (code),
    CONSTRAINT variant_offers_variant_id_fkey FOREIGN KEY (variant_id)
        REFERENCES product_variants(id) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
