export function isBottomNavItemActive(pathname: string, target: string): boolean {
  if (target === '/home') return pathname === '/home';
  return pathname === target || pathname.startsWith(`${target}/`);
}
