import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import clsx from 'clsx';
import { Building2 } from 'lucide-react';

import { platform as platformApi } from '../../api/resources.js';
import { selectActiveSchool, selectTenant } from '../../store/authSlice.js';
import { Select } from '../../components/ui/index.js';

/**
 * Which school a system admin is acting in.
 *
 * A system administrator belongs to no tenant, so without this every
 * school-scoped screen in the portal answers "this endpoint requires a school"
 * — the navigation would offer eight destinations that cannot load. Picking one
 * here sends `x-school-id` on every subsequent request.
 *
 * It is not a backdoor: the server checks the operator holds
 * `platform.cross_tenant`, refuses the header from anyone else, and writes a
 * security log for every request that carries it. This control exists so that
 * access is deliberate and visible rather than implicit.
 *
 * Rendered only for operators; everyone else sees their own school's name in
 * the same place, and has no second school to switch to.
 */
export function SchoolSwitcher({ className }) {
  const dispatch = useDispatch();
  const tenant = useSelector(selectTenant);

  const [options, setOptions] = useState([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    platformApi
      .schools({ limit: 100, sort: 'name' })
      .then(({ data }) => setOptions(data.map((s) => ({ value: s._id, label: s.name }))))
      .catch(() => setFailed(true));
  }, []);

  if (failed) return null;

  return (
    <div className={clsx('flex min-w-0 max-w-xs items-center gap-2', className)}>
      <Building2 className="size-4 shrink-0 text-gray-400 dark:text-gray-500" aria-hidden="true" />
      <Select
        aria-label="Act in a school"
        wrapperClassName="min-w-0 flex-1"
        className="py-1.5 leading-6"
        value={tenant?.schoolId ?? ''}
        onChange={(e) => dispatch(selectActiveSchool(e.target.value || null))}
        options={[{ value: '', label: 'No school — platform only' }, ...options]}
      />
    </div>
  );
}

export default SchoolSwitcher;
