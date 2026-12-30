import { Fragment, lazy, Suspense, type ReactNode } from 'react';
import { Routes, Route, Navigate, useParams } from './lib/router';
import { Layout } from './components/layout/Layout';
import { usePageTitle } from './hooks/usePageTitle';
import { NotFoundPage } from './pages/NotFoundPage';

const Dashboard = lazy(() => import('./components/Dashboard').then(m => ({ default: m.Dashboard })));
const AncestryTreeView = lazy(() => import('./components/ancestry-tree/AncestryTreeView').then(m => ({ default: m.AncestryTreeView })));
const PersonDetail = lazy(() => import('./components/person/PersonDetail').then(m => ({ default: m.PersonDetail })));
const SearchPage = lazy(() => import('./components/search/SearchPage').then(m => ({ default: m.SearchPage })));
const PathFinder = lazy(() => import('./components/path/PathFinder').then(m => ({ default: m.PathFinder })));
const IndexerPage = lazy(() => import('./components/indexer/IndexerPage').then(m => ({ default: m.IndexerPage })));
const AIProvidersPage = lazy(() => import('./pages/AIProviders').then(m => ({ default: m.AIProvidersPage })));
const GenealogyProvidersPage = lazy(() => import('./pages/GenealogyProviders').then(m => ({ default: m.GenealogyProvidersPage })));
const GedcomPage = lazy(() => import('./pages/GedcomPage').then(m => ({ default: m.GedcomPage })));
const BrowserSettingsPage = lazy(() => import('./pages/BrowserSettingsPage').then(m => ({ default: m.BrowserSettingsPage })));
const ReportsPage = lazy(() => import('./pages/ReportsPage').then(m => ({ default: m.ReportsPage })));
const FavoritesPage = lazy(() => import('./components/favorites/FavoritesPage').then(m => ({ default: m.FavoritesPage })));
const SparseTreePage = lazy(() => import('./components/favorites/SparseTreePage').then(m => ({ default: m.SparseTreePage })));
const SparseTreeMapPage = lazy(() => import('./components/favorites/SparseTreeMapPage').then(m => ({ default: m.SparseTreeMapPage })));
const DatabaseFavoritesPage = lazy(() => import('./components/favorites/DatabaseFavoritesPage').then(m => ({ default: m.DatabaseFavoritesPage })));
const TreeStatsPage = lazy(() => import('./components/stats/TreeStatsPage').then(m => ({ default: m.TreeStatsPage })));
const IntegrityPage = lazy(() => import('./components/integrity/IntegrityPage').then(m => ({ default: m.IntegrityPage })));
const VerificationPage = lazy(() => import('./components/verification/VerificationPage').then(m => ({ default: m.VerificationPage })));
const AuditPage = lazy(() => import('./components/audit/AuditPage').then(m => ({ default: m.AuditPage })));
const AncestryUpdatePage = lazy(() => import('./components/ancestry-update').then(m => ({ default: m.AncestryUpdatePage })));
const DeathsPage = lazy(() => import('./components/deaths/DeathsPage').then(m => ({ default: m.DeathsPage })));

function PageLoader() {
  return <div className="flex items-center justify-center py-12 text-app-text-muted">Loading...</div>;
}

function PageTitle({ title }: { title: string }) {
  usePageTitle(title);
  return null;
}

function RoutedPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <PageTitle title={title} />
      <Suspense fallback={<PageLoader />}>{children}</Suspense>
    </>
  );
}

function TreeScopedPage({ title, children }: { title: string; children: ReactNode }) {
  const { dbId } = useParams();
  return <RoutedPage title={title}><Fragment key={dbId}>{children}</Fragment></RoutedPage>;
}

function App() {
  return (
    <Routes>
      <Route path="/" element={<Layout />}>
        <Route index element={<RoutedPage title="Dashboard"><Dashboard /></RoutedPage>} />
        {/* Tree routes with view mode support */}
        <Route path="tree/:dbId" element={<RoutedPage title="Family Tree"><AncestryTreeView /></RoutedPage>} />
        <Route path="tree/:dbId/:personId" element={<RoutedPage title="Family Tree"><AncestryTreeView /></RoutedPage>} />
        <Route path="tree/:dbId/:personId/:viewMode" element={<RoutedPage title="Family Tree"><AncestryTreeView /></RoutedPage>} />
        <Route path="person/:dbId/:personId" element={<RoutedPage title="Person"><PersonDetail /></RoutedPage>} />
        <Route path="search/:dbId" element={<TreeScopedPage title="Search"><SearchPage /></TreeScopedPage>} />
        <Route path="path/:dbId" element={<TreeScopedPage title="Path Finder"><PathFinder /></TreeScopedPage>} />
        <Route path="indexer" element={<RoutedPage title="Indexer"><IndexerPage /></RoutedPage>} />
        <Route path="providers" element={<RoutedPage title="AI Providers"><AIProvidersPage /></RoutedPage>} />
        <Route path="providers/genealogy" element={<RoutedPage title="Genealogy Providers"><GenealogyProvidersPage /></RoutedPage>} />
        {/* Redirects for removed routes */}
        <Route path="providers/genealogy/new" element={<Navigate to="/providers/genealogy" replace />} />
        <Route path="providers/genealogy/:id/edit" element={<Navigate to="/providers/genealogy" replace />} />
        <Route path="providers/scraper" element={<Navigate to="/providers/genealogy" replace />} />
        <Route path="settings/browser" element={<RoutedPage title="Browser Settings"><BrowserSettingsPage /></RoutedPage>} />
        <Route path="settings/reports" element={<RoutedPage title="Test Reports"><ReportsPage /></RoutedPage>} />
        <Route path="tools/gedcom" element={<RoutedPage title="GEDCOM"><GedcomPage /></RoutedPage>} />
        <Route path="deaths" element={<RoutedPage title="Deaths"><DeathsPage /></RoutedPage>} />
        <Route path="favorites" element={<RoutedPage title="Favorites"><FavoritesPage /></RoutedPage>} />
        <Route path="favorites/sparse-tree/:dbId" element={<RoutedPage title="Sparse Tree"><SparseTreePage /></RoutedPage>} />
        <Route path="favorites/sparse-tree/:dbId/map" element={<RoutedPage title="Sparse Tree Map"><SparseTreeMapPage /></RoutedPage>} />
        <Route path="db/:dbId/favorites" element={<RoutedPage title="Database Favorites"><DatabaseFavoritesPage /></RoutedPage>} />
        <Route path="db/:dbId/stats" element={<RoutedPage title="Tree Statistics"><TreeStatsPage /></RoutedPage>} />
        <Route path="db/:dbId/integrity" element={<TreeScopedPage title="Data Integrity"><IntegrityPage /></TreeScopedPage>} />
        <Route path="db/:dbId/integrity/:tab" element={<TreeScopedPage title="Data Integrity"><IntegrityPage /></TreeScopedPage>} />
        <Route path="verify/:dbId" element={<RoutedPage title="Verification Queue"><VerificationPage /></RoutedPage>} />
        <Route path="db/:dbId/audit" element={<RoutedPage title="Tree Auditor"><AuditPage /></RoutedPage>} />
        <Route path="db/:dbId/audit/:tab" element={<RoutedPage title="Tree Auditor"><AuditPage /></RoutedPage>} />
        <Route path="db/:dbId/ancestry-update" element={<RoutedPage title="Ancestry Update"><AncestryUpdatePage /></RoutedPage>} />
        <Route path="*" element={<RoutedPage title="Page not found"><NotFoundPage /></RoutedPage>} />
      </Route>
    </Routes>
  );
}

export default App;
