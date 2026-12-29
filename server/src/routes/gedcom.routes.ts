import { createRouter, type Request, type Response } from '../lib/http.ts';
import { gedcomService } from '../services/gedcom.service.ts';

const router = createRouter();

const requireGedcomContent = (content: string | undefined, res: Response): boolean => {
  if (!content) {
    res.status(400).json({ success: false, error: 'GEDCOM content is required' });
    return false;
  }
  return true;
};

const validateGedcomContent = (content: string, res: Response): boolean => {
  const validation = gedcomService.validateGedcom(content);
  if (!validation.valid) {
    res.status(400).json({ success: false, error: 'Invalid GEDCOM file', details: validation.errors });
    return false;
  }
  return true;
};

/**
 * Export database to GEDCOM format.
 * Details of possibly living people are left out unless `?includeLiving=true`.
 */
router.get('/export/:dbId', async (req: Request<{ dbId: string }>, res: Response) => {
  const { dbId } = req.params;

  const includeLiving = req.query.includeLiving === 'true';
  const gedcom = await gedcomService.exportToGedcom(dbId, { includeLiving });

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${dbId}.ged"`);
  res.send(gedcom);
});

/**
 * Import GEDCOM file (expects JSON body with content, dbName, and optional replace)
 */
router.post('/import', async (req: Request, res: Response) => {
  const { content, dbName, replace } = req.body as { content: string; dbName: string; replace?: boolean };
  if (!requireGedcomContent(content, res)) return;

  if (!dbName) {
    res.status(400).json({ success: false, error: 'Database name is required' });
    return;
  }

  if (!validateGedcomContent(content, res)) return;

  const result = await gedcomService.importGedcom(content, dbName, replace === true);

  res.json({
    success: true,
    data: result
  });
});

/**
 * Validate GEDCOM file without importing
 */
router.post('/validate', (req: Request, res: Response) => {
  const { content } = req.body as { content: string };
  if (!requireGedcomContent(content, res)) return;

  const validation = gedcomService.validateGedcom(content);

  res.json({
    success: true,
    data: validation
  });
});

/**
 * Parse GEDCOM and return preview data
 */
router.post('/preview', (req: Request, res: Response) => {
  const { content } = req.body as { content: string };
  if (!requireGedcomContent(content, res)) return;
  if (!validateGedcomContent(content, res)) return;

  const parsed = gedcomService.parseGedcom(content);

  // Return summary info
  res.json({
    success: true,
    data: {
      header: parsed.header,
      individualCount: Object.keys(parsed.individuals).length,
      familyCount: Object.keys(parsed.families).length,
      // Include first few individuals as preview
      sampleIndividuals: Object.values(parsed.individuals).slice(0, 10).map(p => ({
        id: p.id,
        name: p.name,
        birthDate: p.birth?.date,
        deathDate: p.death?.date
      }))
    }
  });
});

export const gedcomRouter = router;
