import { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { shouldScrollToTop } from '../utils/scrollToTop';

/** Starts a newly opened page at the top; see shouldScrollToTop for when it does not. */
export default function ScrollToTop() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const prevPathname = useRef<string | null>(null);

  useEffect(() => {
    if (shouldScrollToTop(prevPathname.current, location, navigationType)) {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
    prevPathname.current = location.pathname;
  }, [location, navigationType]);

  return null;
}
