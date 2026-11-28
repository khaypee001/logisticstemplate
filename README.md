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

## Firebase Activation & Console Setup

SwiftMove Logistics is wired to the existing Firebase project (`winter-turbine-3wpgt`) and Firestore database (`ai-studio-logisticstemplat-fad335d7-0e7d-404b-8aa1-29df9604be8e`) defined in `firebase-applet-config.json`.

- **Project Display Name (Branding)**: `Logistics` (do **not** alter `projectId`: `winter-turbine-3wpgt`)
- **Firestore Database ID**: `ai-studio-logisticstemplat-fad335d7-0e7d-404b-8aa1-29df9604be8e`
- **Authentication**: Google Sign-In is enabled; optionally enable **Email/Password** under **Firebase Console → Authentication → Sign-in method**.
- **Admin Access**: Verified `petarh225@gmail.com` or server-created documents under `admins/{uid}`.
- **Vercel Domain Connection**: Add your deployed domain (e.g. `logisticstemplate.vercel.app`) under **Firebase Console → Authentication → Settings → Authorized domains**.

