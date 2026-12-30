import { Link } from '../lib/router';

export function NotFoundPage() {
  return (
    <div className="max-w-xl mx-auto py-12 text-center space-y-4">
      <h1 className="text-2xl font-bold text-app-text">Page not found</h1>
      <p className="text-app-text-muted">The page you are looking for does not exist or may have moved.</p>
      <Link to="/" className="inline-block text-app-accent hover:underline">Back to Dashboard</Link>
    </div>
  );
}
