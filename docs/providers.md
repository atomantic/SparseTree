# Genealogy Providers

SparseTree supports multiple genealogy platforms via browser-based scraping.

## Supported Providers

| Provider | Status | Login | Notes |
|----------|--------|-------|-------|
| FamilySearch | Full support | Browser + Google SSO | Primary provider |
| Ancestry | Partial | Browser | Requires subscription |
| WikiTree | Partial | Browser | Public profiles |
| 23andMe | Not supported | — | Tree downloads are unavailable; saved credentials remain removable |

## Configuration

Navigate to `/providers/genealogy` in the web UI to:

- Check login status for each provider
- Log in via the connected browser
- Save credentials for auto-login

## Authentication Flow

### Manual Login

1. Connect to browser at `/settings/browser`
2. Click "Login" on provider card
3. Complete login in browser window
4. Click "Check Session" to verify

### Google SSO (FamilySearch)

1. Connect to browser
2. Select **Google** as the login method on the FamilySearch card
3. Click **Login with Google Now** and complete any prompts in the browser

### Auto-Login

1. Save credentials via "Add Credentials" button
2. Enable "Auto-login" toggle
3. System will auto-login when session expires

**Security Note:** Credentials are stored encrypted in `data/credentials.json` using AES-256-GCM. The encryption key is stored in `data/.credentials-key`. Both files are git-ignored.

## Provider URLs

| Provider | Login URL | Tree URL Pattern |
|----------|-----------|------------------|
| FamilySearch | familysearch.org/auth/familysearch/login | familysearch.org/tree/pedigree/landscape/{id} |
| Ancestry | ancestry.com/account/signin | ancestry.com/family-tree/tree/{treeId}/family |
| WikiTree | wikitree.com/wiki/Special:Userlogin | wikitree.com/wiki/{WikiTreeId} |

## Rate Limiting

Discover All and Ancestry hint processing wait between requests using a random delay within the configured range.

| Provider | Default Min | Default Max |
|----------|-------------|-------------|
| FamilySearch | 500 ms | 1,500 ms |
| Ancestry | 1,000 ms | 3,000 ms |
| WikiTree | 500 ms | 1,500 ms |

Set `providers.<provider>.rateLimit.minDelayMs` and `providers.<provider>.rateLimit.maxDelayMs` in `data/provider-config.json`. Use values from 0 to 2,147,483,647 milliseconds. If the range is missing or invalid, the job uses that provider’s defaults.

## Scraper Architecture

Scrapers implement the `ProviderScraper` interface:

```typescript
interface ProviderScraper {
  provider: BuiltInProvider;
  loginUrl: string;

  checkLoginStatus(page): Promise<boolean>;
  getLoggedInUser(page): Promise<{name?, userId?} | null>;
  scrapePersonById?(page, id): Promise<ScrapedPersonData>;
  performLogin(page, username, password): Promise<boolean>;
}
```

Scrapers: `server/src/services/scrapers/`

## Browser Settings

Navigate to `/settings/browser` for:

- CDP port configuration (default: 9920)
- Auto-connect on server start
- View open browser pages
- Launch/connect/disconnect browser

### Manual Browser Launch

```bash
CDP_PORT=9920 ./.browser/start.sh
```

Profile data persists in `.browser/data/`.

## GEDCOM Import/Export

Navigate to `/tools/gedcom` for:

### Import

1. Upload `.ged` file
2. Preview contents
3. Validate format
4. Import to new database

### Export

1. Select database
2. Optionally check "Include details of living people" (off by default)
3. Download as `.ged` file

### Sources

Sources cited on a person or on their birth, death or burial are imported with their title, author, publisher, repository and page. They appear under "Sources" on the person page and are written back on export. Sources cited anywhere else in the file, such as on a name, an occupation or a marriage, are not imported.

### Living people

Unless that box is checked, anyone who may be living (marked living, or born within the last 110 years with no death or burial record) is exported as "Living" with only sex and family links, and their sources are left out. People with no birth year and no living mark are exported in full.

Supports GEDCOM 5.5.1 format.