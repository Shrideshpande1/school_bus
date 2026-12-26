import { AppLayout } from './AppLayout.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { ROLES } from '../constants/roles.js';

/**
 * Which desk portal the signed-in account gets (`CO-06`).
 *
 * A component rather than a value computed in the route table, because the
 * signed-in user is not known where that table is built — it is constructed
 * once at module load, long before anybody signs in.
 *
 * The two navigations are passed in rather than imported, so this file does
 * not import from `router/`, which imports this. They are route-table data
 * and they stay there.
 *
 * **Nothing here is a security control.** A contractor's narrowing is
 * `services/scopeService.js` on the server, applied in the repository beside
 * `schoolId` and default-deny. This only decides what is worth offering.
 */
export function DeskLayout({ admin, contractor }) {
  const { user } = useAuth();
  const isContractor = user?.role === ROLES.CONTRACTOR_ADMIN;

  return (
    <AppLayout
      navigation={isContractor ? contractor : admin}
      title={isContractor ? 'My fleet' : 'Transport'}
    />
  );
}

export default DeskLayout;
