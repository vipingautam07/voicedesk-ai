import { Firecrawl } from 'firecrawl';

export async function crawlDocumentation(apiKey, url, limit = 5) {
  if (!apiKey) throw new Error('Firecrawl API key is required.');
  if (!url) throw new Error('Documentation URL is required.');
  const firecrawl = new Firecrawl({ apiKey });
  const response = await firecrawl.crawl(url, {
    limit,
    scrapeOptions: { formats: ['markdown', 'html'] },
    pollInterval: 2,
  });

  const rawPages = Array.isArray(response) ? response : (response?.data || []);
  return rawPages.map((page) => {
    const metadata = page?.metadata || {};
    const content = page?.markdown || page?.content || page?.html || '';
    return {
      content,
      url: metadata.sourceURL || metadata.sourceUrl || metadata.url || page?.url || '',
      metadata: {
        title: metadata.title || '',
        description: metadata.description || '',
        language: metadata.language || 'en',
        crawl_date: new Date().toISOString(),
      },
    };
  });
}
