import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Receipt,
  PieChart,
  Users,
  LogOut,
  Wallet,
} from 'lucide-react';
import type { Household, User } from '../types';

export interface NavbarProps {
  user: User;
  households: Household[];
  activeHouseholdId: number | null;
  onSelectHousehold: (id: number) => void;
  onLogout: () => void;
}

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/expenses', label: 'Expenses', icon: Receipt, end: false },
  { to: '/budgets', label: 'Budget', icon: PieChart, end: false },
  { to: '/households', label: 'Households', icon: Users, end: false },
] as const;

/** Top navigation bar with route links, household switcher, user chip, and logout button. */
export function Navbar({
  user,
  households,
  activeHouseholdId,
  onSelectHousehold,
  onLogout,
}: NavbarProps) {
  const userInitial = (
    user.name?.trim()[0] ||
    user.email?.trim()[0] ||
    '?'
  ).toUpperCase();

  return (
    <header className="navbar">
      <NavLink to="/" end className="navbar-brand">
        <Wallet size={20} aria-hidden="true" />
        <span>Expense Tracker</span>
      </NavLink>

      <nav className="navbar-links" aria-label="Primary navigation">
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              isActive ? 'nav-link active' : 'nav-link'
            }
          >
            <Icon size={16} aria-hidden="true" />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="navbar-right">
        <select
          className="household-select"
          aria-label="Active household"
          value={activeHouseholdId ?? ''}
          onChange={(e) => {
            const val = e.target.value;
            if (val !== '') {
              onSelectHousehold(Number(val));
            }
          }}
          disabled={households.length === 0}
        >
          {households.length === 0 ? (
            <option value="">No households</option>
          ) : (
            <>
              {activeHouseholdId === null && (
                <option value="" disabled>
                  Select household
                </option>
              )}
              {households.map((household) => (
                <option key={household.id} value={household.id}>
                  {household.name}
                </option>
              ))}
            </>
          )}
        </select>

        <NavLink
          to="/profile"
          className={({ isActive }) =>
            isActive ? 'user-chip active' : 'user-chip'
          }
          aria-label="Open profile"
        >
          {user.picture ? (
            <img
              src={user.picture}
              alt={user.name}
              className="avatar"
              referrerPolicy="no-referrer"
            />
          ) : (
            <span className="avatar" aria-hidden="true">
              {userInitial}
            </span>
          )}
          <span>{user.name}</span>
        </NavLink>

        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onLogout}
          aria-label="Logout"
        >
          <LogOut size={16} aria-hidden="true" />
          <span>Logout</span>
        </button>
      </div>
    </header>
  );
}
