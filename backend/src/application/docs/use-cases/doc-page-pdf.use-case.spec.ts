import { ExportDocPagePdfUseCase } from './doc-page-pdf.use-case';

/**
 * The PDF renderer is a headless browser loading the page with `setContent`: it
 * has no session, so a stored `/v1/files/<key>` would render as a broken image
 * now that the bucket is private. The HTML it is handed carries signed bucket
 * URLs instead.
 */
describe('ExportDocPagePdfUseCase — images in the PDF', () => {
  const key = 'uploads/2026-10-01/7f3a0c1e-1b2c-4d5e-8f90-a1b2c3d4e5f6-shot.png';
  const appUrl = `https://app.acme.co/v1/files/${key}`;

  it('renders the page with its files signed for the renderer', async () => {
    let rendered = '';
    const signedFor: string[] = [];
    const useCase = new ExportDocPagePdfUseCase(
      { findById: async () => ({ tenantId: 't1', title: 'Spec' }) } as never,
      {
        findById: async () => ({
          tenantId: 't1',
          docId: 'd1',
          title: 'Page',
          content: `<p>see</p><img src="${appUrl}">`,
          coverUrl: appUrl,
          showCover: true,
          showTitle: true,
          links: [],
          attachments: [],
          updatedAt: new Date('2026-10-01'),
        }),
      } as never,
      {
        render: async (html: string) => {
          rendered = html;
          return Buffer.from('%PDF');
        },
      } as never,
      {
        execute: async (tenantId: string, html: string) => {
          signedFor.push(tenantId);
          return html.split(appUrl).join(`https://bucket/${key}?sig=1`);
        },
      } as never,
    );

    const result = await useCase.execute({ docId: 'd1', pageId: 'p1', tenantId: 't1', locale: 'en' });

    expect(result.isSuccess).toBe(true);
    expect(signedFor).toEqual(['t1']);
    expect(rendered).toContain(`https://bucket/${key}?sig=1`);
    expect(rendered).not.toContain(appUrl);
  });
});
