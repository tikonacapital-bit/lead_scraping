require('dotenv').config();
const { chromium } = require('playwright');
const path = require('path');

async function runDiagnostics() {
  const sessionPath = path.resolve(process.env.SESSION_PATH || './.session');
  console.log(`[DIAGNOSTICS] Loading session from: ${sessionPath}`);
  
  const context = await chromium.launchPersistentContext(sessionPath, {
    headless: true,
    ignoreDefaultArgs: ['--enable-automation'],
    args: ['--disable-blink-features=AutomationControlled'],
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  });

  const page = await context.newPage();

  try {
    console.log('[DIAGNOSTICS] Navigating to LinkedIn Feed...');
    await page.goto('https://www.linkedin.com/feed', { waitUntil: 'domcontentloaded', timeout: 30000 });
    
    // Wait for redirect to settle
    await page.waitForTimeout(5000);

    const currentUrl = page.url();
    const pageTitle = await page.title();
    console.log(`[DIAGNOSTICS] Final URL: ${currentUrl}`);
    console.log(`[DIAGNOSTICS] Page Title: "${pageTitle}"`);

    const screenshotPath = path.resolve(__dirname, 'diagnostics.png');
    await page.screenshot({ path: screenshotPath });
    console.log(`[DIAGNOSTICS] Saved screenshot to: ${screenshotPath}`);

    if (currentUrl.includes('linkedin.com/feed')) {
      console.log('✅ SUCCESS: You are successfully logged in on this machine/VPS.');
    } else if (currentUrl.includes('checkpoint/challenge')) {
      console.log('⚠️ CHALLENGE: LinkedIn is presenting a Security CAPTCHA or Email/SMS verification challenge.');
      console.log('👉 Solution: Run the session helper on the VPS in headed/non-headless mode or configure a proxy.');
    } else if (currentUrl.includes('login') || currentUrl.includes('signup')) {
      console.log('❌ NOT LOGGED IN: The session cookies in your .session/ directory are either expired, missing, or rejected by LinkedIn.');
      console.log('👉 Solution: You must re-authenticate and save a fresh session.');
    } else {
      console.log('❓ UNKNOWN STATE: LinkedIn redirected to an unexpected page.');
    }
  } catch (err) {
    console.error('❌ ERROR during diagnostics:', err.message);
  } finally {
    await context.close();
  }
}

runDiagnostics();
