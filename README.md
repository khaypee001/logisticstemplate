# SwiftMove Logistics

Production-ready multi-page freight & logistics website configured for **Vercel** deployment with serverless API endpoints (`/api/quote`, `/api/track`, `/api/health`) and a matching local Express server (`server.js`).

## Project Structure

- `public/` — Static pages (`index.html`, `services.html`, `ocean.html`, `air.html`, `road.html`, `customs.html`, `tracking.html`, `about.html`, `contact.html`, `privacy.html`, `terms.html`, `404.html`), `styles.css`, `app.js`, `favicon.svg`, `og-image.jpg`, `robots.txt`, and `sitemap.xml`
- `api/` — Vercel Serverless Functions (also mounted by `server.js` locally):
  - `POST /api/quote` — Validates quote form submissions, blocks bot spam via honeypot, and optionally sends email via Resend or forwards to a webhook
  - `GET /api/track?ref=...` — Returns shipment status and milestone timeline
  - `GET /api/health` — Health check endpoint
- `vercel.json` — Clean URLs, `public` output directory, security headers, and static asset caching

## Deploy to Vercel

1. Push this repository to GitHub/GitLab/Bitbucket and import it in **Vercel**, or run:
   ```bash
   npx vercel --prod
   ```
2. Vercel automatically reads `vercel.json`, serves `public/` with clean URLs (`/services`, `/tracking`, `/contact`), and deploys `api/*.js` as serverless functions.
3. Optional **Environment Variables** in Vercel Project Settings:
   - `RESEND_API_KEY` and `QUOTE_TO_EMAIL` (plus optional `QUOTE_FROM_EMAIL`) to receive quote submissions in your inbox via [Resend](https://resend.com).
   - `QUOTE_WEBHOOK_URL` (`https://...`) to forward quote submissions to Slack, Zapier, Make, or your CRM.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Client Customization Checklist

Before handing over to the final domain, update:
- **Contact info & WhatsApp link** in `public/*.html` (`quotes@swiftmovelogistics.com`, `+1 (555) 010-0199`, `https://wa.me/15550100199`, office address)
- **Domain URLs** in `public/sitemap.xml` (`https://swiftmovelogistics.com/...`)
- **Live shipment records** in `api/track.js` (or connect your TMS/carrier API inside `api/track.js`)
