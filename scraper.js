require('dotenv').config();
const { chromium } = require('playwright');
const path = require('path');

// Helper to delay execution with some randomness (simulating human behavior)
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms + Math.random() * 1000));

/**
 * Clean up LinkedIn profile URL by removing query tracking parameters
 */
function cleanProfileUrl(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.hostname}${parsed.pathname}`;
  } catch (e) {
    return url;
  }
}

/**
 * Attempts to guess or resolve the company website domain using Clearbit Autocomplete API
 */
async function resolveCompanyDomain(companyName) {
  if (!companyName) return '';

  // Clean special characters
  let cleaned = companyName.replace(/[^\w\s]/gi, '').trim();

  // Strip common corporate suffixes to improve API lookup relevance
  cleaned = cleaned.replace(/\b(limited|ltd|pvt|private|gmbh|sa|co|corp|corporation|inc|incorporated|group)\b/gi, '').trim();

  if (cleaned.length < 2) return '';

  try {
    const res = await fetch(`https://autocomplete.clearbit.com/v1/companies/suggest?query=${encodeURIComponent(cleaned)}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.length > 0) {
        return data[0].domain || '';
      }
    }
  } catch (err) {
    // Fail silently
  }
  return '';
}

/**
 * Parses company name from a user's headline or simple-insight snippet
 */
function parseCompanyName(headline, insightText) {
  // 1. Try to extract from the "Current:" insight badge if available
  if (insightText && insightText.toLowerCase().includes('current:')) {
    const parts = insightText.split(/current:/i);
    if (parts[1]) {
      return parts[1].trim();
    }
  }

  if (!headline) return '';

  // 2. Try regex patterns from headline
  const patterns = [
    /\bat\s+([^,|•\-\n()]+)/i,
    /@\s+([^,|•\-\n()]+)/i,
    /\|\s+([^,|•\-\n()]+)/i
  ];

  for (const pattern of patterns) {
    const match = headline.match(pattern);
    if (match && match[1]) {
      const company = match[1].trim();
      // Validate length to avoid capturing noise
      if (company.length > 1 && company.length < 50) {
        return company;
      }
    }
  }

  return '';
}

/**
 * Main Scraper Function
 */
async function scrapeLinkedIn({ searchQueries, locations = [], maxItems = 10 }) {
  const sessionPath = path.resolve(process.env.SESSION_PATH || './.session');
  console.log(`[SCRAPER] Launching headless browser with session context...`);

  const context = await chromium.launchPersistentContext(sessionPath, {
    headless: true,
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      '--disable-blink-features=AutomationControlled'
    ],
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 800 }
  });

  const page = await context.newPage();
  const leads = [];

  try {
    // Combine search queries and locations
    const targetQueries = [];
    if (locations.length > 0) {
      for (const query of searchQueries) {
        for (const loc of locations) {
          // Check if query already has location info to prevent duplication
          if (query.toLowerCase().includes(loc.split(',')[0].trim().toLowerCase())) {
            targetQueries.push(query);
          } else {
            targetQueries.push(`${query} ${loc}`);
          }
        }
      }
    } else {
      targetQueries.push(...searchQueries);
    }

    // Remove duplicates from combined target queries
    const uniqueQueries = [...new Set(targetQueries)];
    console.log(`[SCRAPER] Total generated search combinations:`, uniqueQueries);

    for (const query of uniqueQueries) {
      if (leads.length >= maxItems) break;

      console.log(`[SCRAPER] Processing search query: "${query}"`);
      let currentPage = 1;
      let consecutiveEmptyPages = 0;

      while (leads.length < maxItems && consecutiveEmptyPages < 2) {
        const searchUrl = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(query)}&page=${currentPage}&origin=GLOBAL_SEARCH_HEADER`;
        console.log(`[SCRAPER] Navigating to page ${currentPage}: ${searchUrl}`);

        await page.goto(searchUrl, { waitUntil: 'domcontentloaded' });
        await delay(3000); // Wait for scripts to execute

        // Check if we got redirected to the login or verification challenge pages
        const currentUrl = page.url();
        const pageTitle = await page.title();

        if (currentUrl.includes('linkedin.com/checkpoint/lg/login') || currentUrl.includes('linkedin.com/login')) {
          throw new Error('LinkedIn Session Expired or Invalid! Please run session_helper.js to log in.');
        }

        if (currentUrl.includes('linkedin.com/checkpoint/challenge') || pageTitle.includes('Security Challenge')) {
          throw new Error('LinkedIn Security Verification (CAPTCHA/2FA) detected! Please run session_helper.js to solve the challenge.');
        }

        // Wait for search result items or empty state wrapper.
        // LinkedIn currently uses dynamic class names (e.g., '_54096e47', 'edb9dae4') but we can find profiles by finding <a> elements containing "/in/".
        try {
          await page.waitForSelector('a[href*="/in/"]', { timeout: 10000 });
        } catch (e) {
          console.log(`[SCRAPER] Timeout waiting for results. Current URL: ${currentUrl} | Page Title: "${pageTitle}"`);
          const screenshotPath = path.resolve(__dirname, 'search_timeout.png');
          await page.screenshot({ path: screenshotPath });
          console.log(`[SCRAPER] Debug screenshot saved to: ${screenshotPath}`);
        }

        // Scroll down to load all items (lazy loading images and components)
        console.log('[SCRAPER] Scrolling to load lazy components...');
        for (let i = 0; i < 4; i++) {
          await page.evaluate(() => window.scrollBy(0, 300));
          await delay(800);
        }

        // Extract list of profile search results by identifying unique profile link structures.
        // We will evaluate the parsing directly in the page context to handle dynamic layouts robustly.
        const parsedLeads = await page.evaluate(() => {
          const leadsList = [];

          // Get all links pointing to profile pages
          const profileLinks = Array.from(document.querySelectorAll('a'))
            .filter(a => a.href && a.href.includes('/in/') && !a.href.includes('/in/unavailable'));

          // Use a Set to track processed profile URLs to prevent duplicates on the same page
          const processedUrls = new Set();

          for (const link of profileLinks) {
            try {
              // Clean profile URL
              const rawUrl = link.href;
              const cleanUrl = rawUrl.split('?')[0];

              if (processedUrls.has(cleanUrl) || cleanUrl.includes('/search/results')) {
                continue;
              }
              processedUrls.add(cleanUrl);

              // Traverse up to find structural wrapper (which usually contains the name, subtitle, location, and metadata)
              // We go up to find the closest wrapper element that holds both the link and other texts.
              let container = link.parentElement;
              // Traverse up to 8 levels to find a container that has subtitles/locations
              let iterations = 0;
              let headline = '';
              let location = '';
              let companyName = '';
              let fullNameText = '';

              // Extract text from the main profile link element (which contains the name, headline, location, etc.)
              const innerText = link.innerText || '';
              const textParts = innerText.split('\n').map(p => p.trim()).filter(Boolean);

              if (textParts.length >= 2) {
                // Format: [ "Name", "• 3rd+", "CFO at Bata India Limited", "India", "Connect", ... ]
                fullNameText = textParts[0].split(' ')[0] + ' ' + (textParts[0].split(' ').slice(1).join(' ').replace(/•.*/, '').trim());
                headline = textParts[2] || textParts[1] || '';
                location = textParts[3] || textParts[2] || '';
              } else {
                // If it's a simple text link (just the name), look in surrounding elements
                fullNameText = link.innerText.trim();
                while (container && iterations < 8) {
                  const textContent = container.innerText || '';
                  const lines = textContent.split('\n').map(l => l.trim()).filter(Boolean);
                  if (lines.length > 2) {
                    // Try to guess headline and location from lines
                    const nameIndex = lines.findIndex(l => l.includes(fullNameText));
                    if (nameIndex !== -1) {
                      headline = lines[nameIndex + 1] || '';
                      location = lines[nameIndex + 2] || '';

                      // Check for company info
                      const currentLine = lines.find(l => l.toLowerCase().startsWith('current:'));
                      if (currentLine) {
                        companyName = currentLine.replace(/current:/i, '').trim();
                      }
                      break;
                    }
                  }
                  container = container.parentElement;
                  iterations++;
                }
              }

              // Double check name formatting (remove credentials or connect text suffixes)
              if (fullNameText.includes('\n')) {
                fullNameText = fullNameText.split('\n')[0].trim();
              }
              fullNameText = fullNameText.replace(/\s+•.*/, '').trim();

              const nameParts = fullNameText.split(/\s+/);
              const firstName = nameParts[0] || '';
              const lastName = nameParts.slice(1).join(' ') || '';

              // Fallback company name parsing from headline if not resolved via "Current:" tag
              if (!companyName && headline) {
                const patterns = [
                  /\bat\s+([^,|•\-\n()]+)/i,
                  /@\s+([^,|•\-\n()]+)/i,
                  /\|\s+([^,|•\-\n()]+)/i
                ];
                for (const pattern of patterns) {
                  const match = headline.match(pattern);
                  if (match && match[1]) {
                    const comp = match[1].trim();
                    if (comp.length > 1 && comp.length < 50) {
                      companyName = comp;
                      break;
                    }
                  }
                }
              }

              leadsList.push({
                firstName,
                lastName,
                fullName: fullNameText,
                headline,
                location,
                companyName,
                profileUrl: cleanUrl,
                companyDomain: ''
              });
            } catch (err) {
              // Skip failed individual item
            }
          }
          return leadsList;
        });

        if (parsedLeads.length === 0) {
          console.log(`[SCRAPER] No results parsed on page ${currentPage}.`);
          consecutiveEmptyPages++;
          break;
        }

        consecutiveEmptyPages = 0;
        console.log(`[SCRAPER] Successfully parsed ${parsedLeads.length} leads on page ${currentPage}.`);

        for (const lead of parsedLeads) {
          if (leads.length >= maxItems) break;
          leads.push(lead);
        }

        // Check if there is a next page
        const nextButton = await page.$('button.artdeco-pagination__button--next');
        const isNextDisabled = nextButton ? await nextButton.getAttribute('disabled') : true;

        if (nextButton && isNextDisabled === null) {
          currentPage++;
          await delay(2000); // Grace period before next page
        } else {
          console.log(`[SCRAPER] Reached last search result page.`);
          break;
        }
      }
    }

    // Resolve domains for the collected leads asynchronously with Clearbit API
    console.log(`[SCRAPER] Resolving company domains for ${leads.length} leads...`);
    for (const lead of leads) {
      if (lead.companyName) {
        lead.companyDomain = await resolveCompanyDomain(lead.companyName);
      }
    }

    console.log(`[SUCCESS] Scraped ${leads.length} leads successfully!`);
    return leads;

  } catch (error) {
    console.error(`[FATAL ERROR] Scraping failed:`, error.message);
    throw error;
  } finally {
    await context.close();
  }
}

module.exports = { scrapeLinkedIn };
