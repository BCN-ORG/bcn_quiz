import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { Request as ExpressRequest } from 'express';

/**
 * Shared Anti-Bot / Anti-AI-Agent Guard for Quiz, Attempt, Boss, and PvP endpoints.
 * Blocks automated HTTP clients, headless browsers, and AI browser-agent frameworks,
 * and enforces browser Origin / Sec-Fetch-Site on mutating requests in production.
 */
const BOT_UA_PATTERNS: RegExp[] = [
  /curl\//i,
  /wget\//i,
  /python-requests/i,
  /python-urllib/i,
  /aiohttp/i,
  /httpx/i,
  /scrapy/i,
  /node-fetch/i,
  /undici/i,
  /axios\//i,
  /got\//i,
  /go-http-client/i,
  /java\/\d/i,
  /okhttp/i,
  /postmanruntime/i,
  /insomnia/i,
  /httpie/i,
  /headlesschrome/i,
  /phantomjs/i,
  /selenium/i,
  /webdriver/i,
  /playwright/i,
  /puppeteer/i,
  /electron\//i,
  /browser-use/i,
  /stagehand/i,
  /openai/i,
  /chatgpt/i,
  /anthropic/i,
  /claude/i,
  /perplexity/i,
  /(?:^|[^a-z])(?:google|bing|gpt|claude|openai|anthropic|perplexity|ahrefs|semrush|discord|telegram|slack)bot\b/i,
  /crawler/i,
  /spider/i,
];

const BUILTIN_ALLOWED_ORIGIN_PATTERNS: RegExp[] = [
  /^https:\/\/([a-z0-9-]+\.)?bcn\.id\.vn$/i,
  /^https:\/\/([a-z0-9-]+\.)?uside\.id\.vn$/i,
  /^https:\/\/([a-z0-9-]+\.)?uside\.studio$/i,
  /^https:\/\/[a-z0-9-]+\.vercel\.app$/i,
];

@Injectable()
export class AntiBotGuard implements CanActivate {
  private readonly logger = new Logger(AntiBotGuard.name);

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<ExpressRequest>();
    const ua = String(req.headers['user-agent'] ?? '').trim();

    if (!ua || ua.length < 10 || BOT_UA_PATTERNS.some((re) => re.test(ua))) {
      this.logger.warn(
        `[AntiBotGuard] Blocked automated UA path=${req.path} ua=${ua.slice(0, 120)}`,
      );
      throw new ForbiddenException(
        'Trình duyệt hoặc công cụ tự động không được phép tham gia làm bài.',
      );
    }

    // Only enforce Origin / Sec-Fetch-Site on mutating requests in production.
    // Browsers omit Origin on same-origin GET and EventSource (@Sse) requests.
    const method = String(req.method ?? 'GET').toUpperCase();
    const isMutating =
      method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';

    if (process.env.NODE_ENV === 'production' && isMutating) {
      const origin = String(req.headers['origin'] ?? '').trim();
      const secFetchSite = String(req.headers['sec-fetch-site'] ?? '')
        .trim()
        .toLowerCase();

      const hasValidSecFetch =
        secFetchSite === 'same-origin' || secFetchSite === 'same-site';
      const hasValidOrigin = origin
        ? this.isAllowedOrigin(origin)
        : hasValidSecFetch;

      if (!hasValidOrigin && !hasValidSecFetch) {
        this.logger.warn(
          `[AntiBotGuard] Blocked invalid origin method=${method} path=${req.path} origin=${origin} secFetchSite=${secFetchSite}`,
        );
        throw new ForbiddenException(
          'Yêu cầu không hợp lệ — vui lòng làm bài trực tiếp trên trình duyệt web chính thức.',
        );
      }
    }

    return true;
  }

  private isAllowedOrigin(origin: string): boolean {
    const normalized = origin.replace(/\/+$/, '').toLowerCase();
    if (BUILTIN_ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(normalized))) {
      return true;
    }

    const configured = [
      process.env.FRONTEND_URL,
      process.env.CORS_ORIGINS,
      process.env.CORS_ORIGIN,
    ]
      .filter((v): v is string => Boolean(v && v.trim()))
      .flatMap((v) => v.split(','))
      .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
      .filter(Boolean);

    if (configured.length === 0) return true;
    return configured.includes(normalized);
  }
}
