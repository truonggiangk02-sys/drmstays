declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    ADMIN_PASSWORD?: string;
    /** Secret for POST /api/journal-intake (the Make scenario). At least 32 characters; without it the door does not exist. */
    JOURNAL_INTAKE_TOKEN?: string;
    /** Hosts the intake may copy photos from, comma-separated. Default: res.cloudinary.com. */
    INTAKE_IMAGE_HOSTS?: string;
    SITE_URL?: string;
    TELEGRAM_BOT_TOKEN?: string;
    TELEGRAM_CHAT_ID?: string;
    STAYDESK_CATALOG_URL?: string;
    STAYDESK_CATALOG_SECRET?: string;
    PREVIEW_DEMO?: string;
    STAGING?: string;
    GA_MEASUREMENT_ID?: string;
    USD_VND_RATE?: string;
    COMING_SOON?: string;
    REDIRECT_HOSTS?: string;
    OPENAI_API_KEY?: string;
    HERE_API_KEY?: string;
  }
}
