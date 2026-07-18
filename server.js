require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { scrapeLinkedIn } = require('./scraper');

const app = express();
const PORT = process.env.PORT || 3000;

// Enable CORS and JSON parsing
app.use(cors());
app.use(express.json());

// Basic health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'healthy', timestamp: new Date() });
});

// Main scraping endpoint
app.post('/scrape', async (req, res) => {
  const { searchQueries, locations, maxItems } = req.body;

  // Validation
  if (!searchQueries || !Array.isArray(searchQueries) || searchQueries.length === 0) {
    return res.status(400).json({
      error: 'Invalid Request',
      message: 'searchQueries must be a non-empty array of strings.'
    });
  }

  const parsedMaxItems = parseInt(maxItems, 10) || 10;

  console.log(`\n========================================`);
  console.log(`[SERVER] Received scrape request at ${new Date().toISOString()}`);
  console.log(`Queries:`, searchQueries);
  console.log(`Locations:`, locations || 'None');
  console.log(`Max Items:`, parsedMaxItems);
  console.log(`========================================`);

  try {
    const results = await scrapeLinkedIn({
      searchQueries,
      locations: Array.isArray(locations) ? locations : [],
      maxItems: parsedMaxItems
    });

    res.json({ data: results });
  } catch (error) {
    console.error('[SERVER ERROR] Error during scraping:', error.message);
    res.status(500).json({
      error: 'Scraping Failed',
      message: error.message
    });
  }
});

// Start the Express server
app.listen(PORT, () => {
  console.log(`========================================`);
  console.log(`LinkedIn Scraper Service listening on:`);
  console.log(`👉 http://localhost:${PORT}`);
  console.log(`========================================`);
});
