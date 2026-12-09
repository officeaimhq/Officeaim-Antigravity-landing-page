// Netlify Function: /.netlify/functions/news-rss
// Public routes (via netlify.toml): /rss.xml and /news/rss.xml
// Dynamically serves an RSS 2.0 feed of published OfficeAIM news from Supabase
// with zero Netlify rebuilds required when new articles are published.

const SITE_URL = 'https://officeaimhq.netlify.app';
const FEED_URL = `${SITE_URL}/rss.xml`;
const NEWS_PAGE_URL = `${SITE_URL}/news.html`;
const DEFAULT_IMAGE_URL = `${SITE_URL}/images/newsletter_hero.png`;
const MAX_ITEMS = 50;

function stripInvalidXmlChars(value) {
    return String(value ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

function escapeXml(value) {
    return stripInvalidXmlChars(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function wrapCdata(value) {
    return `<![CDATA[${stripInvalidXmlChars(value).replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
}

function extractYouTubeId(url) {
    if (!url || typeof url !== 'string') return null;
    const trimmed = url.trim();
    if (!trimmed) return null;
    const lower = trimmed.toLowerCase();
    if (lower === 'not published' || lower.startsWith('youtube: not published')) return null;

    const match = trimmed.match(
        /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/
    );
    return match ? match[1] : null;
}

function buildExcerpt(description, title) {
    const raw = stripInvalidXmlChars(description || '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    if (!raw) return stripInvalidXmlChars(title || 'OfficeAIM Newsroom dispatch.');
    if (raw.length <= 320) return raw;
    return `${raw.slice(0, 317).trimEnd()}...`;
}

function buildHtmlContent(description, ytId) {
    const cleanText = stripInvalidXmlChars(description || '').trim();
    const paragraphs = cleanText
        ? cleanText
              .split(/\n{2,}/)
              .map((p) => p.trim())
              .filter(Boolean)
              .map((p) => `<p>${escapeXml(p).replace(/\n/g, '<br/>')}</p>`)
              .join('\n')
        : '';

    const videoBlock = ytId
        ? `<p><a href="https://www.youtube.com/watch?v=${ytId}">Watch the companion video on YouTube</a></p>`
        : '';

    return [paragraphs, videoBlock].filter(Boolean).join('\n');
}

function toRfc822Date(value) {
    const parsed = value ? new Date(value) : new Date();
    return Number.isNaN(parsed.getTime()) ? new Date().toUTCString() : parsed.toUTCString();
}

function buildRssXml(items) {
    const lastBuildDate = items.length > 0
        ? toRfc822Date(items[0].published_at || items[0].created_at)
        : new Date().toUTCString();

    const itemsXml = items
        .map((item) => {
            const id = item.id ?? '';
            const title = (item.title || 'Untitled Dispatch').trim();
            const category = (item.category || 'Generative AI').trim();
            const pubDate = toRfc822Date(item.published_at || item.created_at);
            const itemLink = `${NEWS_PAGE_URL}?article=${encodeURIComponent(String(id))}`;
            const ytId = extractYouTubeId(item.youtube_url);
            const imageUrl = ytId
                ? `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`
                : DEFAULT_IMAGE_URL;
            const imageType = ytId ? 'image/jpeg' : 'image/png';
            const excerpt = buildExcerpt(item.description, title);
            const contentHtml = buildHtmlContent(item.description, ytId);

            return [
                '    <item>',
                `      <title>${escapeXml(title)}</title>`,
                `      <link>${escapeXml(itemLink)}</link>`,
                `      <guid isPermaLink="false">${escapeXml(`officeaim-news-${id}`)}</guid>`,
                `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
                `      <category>${escapeXml(category)}</category>`,
                `      <description>${escapeXml(excerpt)}</description>`,
                contentHtml ? `      <content:encoded>${wrapCdata(contentHtml)}</content:encoded>` : '',
                `      <media:thumbnail url="${escapeXml(imageUrl)}" />`,
                `      <enclosure url="${escapeXml(imageUrl)}" length="0" type="${imageType}" />`,
                '    </item>',
            ]
                .filter(Boolean)
                .join('\n');
        })
        .join('\n');

    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:media="http://search.yahoo.com/mrss/">',
        '  <channel>',
        '    <title>OfficeAIM Newsroom &amp; Autonomous Intelligence</title>',
        `    <link>${NEWS_PAGE_URL}</link>`,
        '    <description>Latest AI news, autonomous workflows, research releases, and dispatches from the OfficeAIM open educational lab.</description>',
        '    <language>en-us</language>',
        `    <lastBuildDate>${escapeXml(lastBuildDate)}</lastBuildDate>`,
        '    <ttl>15</ttl>',
        `    <atom:link href="${FEED_URL}" rel="self" type="application/rss+xml" />`,
        '    <image>',
        `      <url>${SITE_URL}/images/logo_premium.png</url>`,
        '      <title>OfficeAIM Newsroom</title>',
        `      <link>${NEWS_PAGE_URL}</link>`,
        '    </image>',
        itemsXml,
        '  </channel>',
        '</rss>',
        '',
    ].join('\n');
}

exports.buildRssXml = buildRssXml;

exports.handler = async (event) => {
    const method = (event.httpMethod || 'GET').toUpperCase();
    const baseHeaders = {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=300, s-maxage=900',
        'Netlify-CDN-Cache-Control': 'public, s-maxage=900, stale-while-revalidate=3600',
    };

    if (method !== 'GET' && method !== 'HEAD') {
        return {
            statusCode: 405,
            headers: { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' },
            body: 'Method not allowed. Use GET or HEAD.',
        };
    }

    const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
    const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';

    if (!supabaseUrl || !supabaseAnonKey) {
        return {
            statusCode: 500,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            body: 'RSS feed configuration missing: SUPABASE_URL or SUPABASE_ANON_KEY not set.',
        };
    }

    try {
        const selectCols = 'id,title,description,youtube_url,category,published,published_at,created_at';
        const endpoint = `${supabaseUrl}/rest/v1/news?select=${selectCols}&published=eq.true&order=published_at.desc&limit=${MAX_ITEMS}`;

        const res = await fetch(endpoint, {
            method: 'GET',
            headers: {
                apikey: supabaseAnonKey,
                Authorization: `Bearer ${supabaseAnonKey}`,
                Accept: 'application/json',
            },
        });

        if (!res.ok) {
            return {
                statusCode: 502,
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
                body: `Upstream news query failed with status ${res.status}.`,
            };
        }

        const items = await res.json();
        const xml = buildRssXml(Array.isArray(items) ? items : []);

        return {
            statusCode: 200,
            headers: baseHeaders,
            body: method === 'HEAD' ? '' : xml,
        };
    } catch (err) {
        console.error('[news-rss] Failed to generate RSS feed:', err);
        return {
            statusCode: 500,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            body: 'Unable to generate RSS feed at this time.',
        };
    }
};
