import { useEffect, useState } from 'react';

/** hash 路由（#/conn），部署时不需要服务器做 SPA 回退 */
export function useHashRoute(defaultRoute: string): [string, (r: string) => void] {
  const read = () => window.location.hash.replace(/^#\/?/, '') || defaultRoute;
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  });
  return [route, (r) => (window.location.hash = '/' + r)];
}
