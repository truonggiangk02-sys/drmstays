-- Journal articles: a readable address (slug) and publish/update dates, for search engines (Article data, sitemap lastmod).
-- slug is empty for every other kind of content item; the unique index only applies to items that have one.
ALTER TABLE site_content_items ADD COLUMN slug text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE site_content_items ADD COLUMN published_at text;
--> statement-breakpoint
ALTER TABLE site_content_items ADD COLUMN updated_at text;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_site_content_items_slug ON site_content_items (section, slug) WHERE slug <> '';
--> statement-breakpoint
UPDATE site_content_items SET published_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE section = 'journal' AND published_at IS NULL;
