import { describe, expect, it } from 'vitest';
import { isBottomNavItemActive } from './navigation';

describe('bottom navigation active state', () => {
  it('activates only the home item on the home route', () => {
    expect(isBottomNavItemActive('/home', '/home')).toBe(true);
    expect(isBottomNavItemActive('/home', '/daily')).toBe(false);
    expect(isBottomNavItemActive('/home', '/profile')).toBe(false);
    expect(isBottomNavItemActive('/home', '/leaderboard')).toBe(false);
  });

  it.each(['/daily', '/profile', '/leaderboard'] as const)('activates %s when its route is selected', (pathname) => {
    expect(isBottomNavItemActive(pathname, pathname)).toBe(true);
    expect(isBottomNavItemActive(pathname, '/home')).toBe(false);
  });

  it('supports nested routes without falsely activating home', () => {
    expect(isBottomNavItemActive('/profile/settings', '/profile')).toBe(true);
    expect(isBottomNavItemActive('/daily/result', '/daily')).toBe(true);
    expect(isBottomNavItemActive('/leaderboard', '/profile')).toBe(false);
  });
});
