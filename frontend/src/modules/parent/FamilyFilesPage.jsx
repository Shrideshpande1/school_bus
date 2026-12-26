import { useCallback } from 'react';
import { FolderOpen } from 'lucide-react';

import { filesApi } from '../../api/resources.js';
import { useRecord } from '../../hooks/useResource.js';
import { Card, EmptyState, ErrorState, LoadingState } from '../../components/ui/index.js';
import { FileList } from '../files/FileList.jsx';

/**
 * Files shared with this family (`PA-12`).
 *
 * Invoices, circulars, forms — whatever the office sent, plus anything
 * attached to one of their own children. The endpoint takes no identifier and
 * the server decides the list, so there is nothing here to scope wrongly: a
 * parent cannot ask for another family's files because there is nowhere to
 * name one.
 */
export function FamilyFilesPage() {
  const fetcher = useCallback(() => filesApi.mine(), []);
  const { data, loading, error, reload } = useRecord(fetcher, 'my-files');

  if (loading && !data) return <LoadingState label="Loading your files…" />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const items = data ?? [];

  if (items.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={FolderOpen}
          title="Nothing shared with you yet"
          description="Circulars, invoices and forms from the school will appear here, along with anything about your child."
        />
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-500 dark:text-gray-400">
        {items.length} {items.length === 1 ? 'file' : 'files'} shared with you.
      </p>

      <FileList files={items} onChanged={reload} />
    </div>
  );
}

export default FamilyFilesPage;
