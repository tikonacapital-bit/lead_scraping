# 🎯 Tikona Capital - LinkedIn Local Scraper Service

This service replaces external paid APIs (like Apify) in your n8n lead generation workflow. It runs locally on your machine, utilizing your residential IP to avoid automated scraping bans and Cloudflare protection.

The service uses **Playwright** to open a headless browser, logs into LinkedIn using a saved persistent session, scrapes search results, and resolves company website domains (using Clearbit's autocomplete API) so that the Hunter.io email finder step works seamlessly.

---

## 🛠️ Requirements & Setup

### 1. Install Node.js
Ensure you have Node.js (v18+) installed on your system.

### 2. Browser Binaries Installation
First, open your terminal inside this project folder (`leads_scraper`) and ensure the Playwright Chromium browser binary is downloaded:
```bash
npx playwright install chromium
```

### 3. Session Initialization (One-Time Login)
LinkedIn requires a logged-in user to see search results. Rather than typing credentials in an automated script (which triggers captchas and locks accounts), you will log in once manually:

```bash
node session_helper.js
```

*   **What this does:** It opens a headed Chrome browser window pointing to LinkedIn.
*   **Action Required:** Enter your LinkedIn username and password, complete any 2FA/verification code, and navigate to your home feed.
*   **To Save:** Simply **close the browser window manually**. This persists cookies and state to the local `.session/` directory.

---

## 🚀 Running the Scraper API

Once the session is saved, you can launch the local API service:

```bash
node server.js
```

This starts the Express server on **`http://localhost:3000`**.

### Testing the Service (Local Request)
To test if it's working, you can open another terminal window and run:

```bash
curl -X POST http://localhost:3000/scrape \
  -H "Content-Type: application/json" \
  -d '{"searchQueries": ["CFO Mumbai"], "maxItems": 5}'
```

The output will be a clean JSON array representing your leads:
```json
[
  {
    "firstName": "Rahul",
    "lastName": "Sharma",
    "fullName": "Rahul Sharma",
    "headline": "CFO at Tikona Capital | Chartered Accountant",
    "location": "Mumbai, Maharashtra, India",
    "companyName": "Tikona Capital",
    "profileUrl": "https://www.linkedin.com/in/rahulsharma",
    "companyDomain": "tikonacapital.com"
  }
]
```

---

## 🔗 n8n Integration

To swap Apify with your new local scraper, update the second node in your n8n workflow (**Start Apify LinkedIn Scraper**):

### Before (Apify API):
*   **Method:** `POST`
*   **URL:** `https://api.apify.com/v2/acts/curious_coder~linkedin-people-search-scraper/runs?...`
*   **Body:** `searchQueries`, `maxItems`, `locations`

### After (Your Custom Scraper):
*   **Method:** `POST`
*   **URL:** `http://localhost:3000/scrape`
*   **Send Body:** `true`
*   **Specify Body:** `json`
*   **JSON Body:**
```json
{
  "searchQueries": [
    "VP Finance Mumbai",
    "CFO Mumbai",
    "Founder Director SME Mumbai",
    "Portfolio Manager India",
    "CA CFA Investor Mumbai"
  ],
  "maxItems": 50,
  "locations": ["Mumbai, India", "Delhi, India", "Bangalore, India", "Pune, India"]
}
```

> [!TIP]
> Make sure your n8n instance can connect to your local network (`localhost`). If running n8n in a Docker container on the same machine, use `http://host.docker.internal:3000/scrape` instead of `localhost`.

---

## ⚙️ How it works
1. **Express Server** receives search parameters from n8n.
2. **Playwright** starts in headless mode, loading the persistent browser profile inside `.session/`.
3. It performs searches using LinkedIn's search URL.
4. It scrolls page by page (lazy loading details) and parses profile metadata (Names, Headlines, Location, Profile URLs).
5. It extracts the company name from the profile subtitle/insight and queries **Clearbit's Autocomplete API** to dynamically resolve the company domain for **Hunter.io**.
6. The service returns clean data to n8n, which automatically pipes it into your email finder, sheet updater, and Telegram messenger.
