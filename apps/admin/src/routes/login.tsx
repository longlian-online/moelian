import { createFileRoute, useNavigate } from '@tanstack/react-router';

import { redirectAuthenticatedFromLogin } from '@/features/auth/auth-guards';
import { LoginPage } from '@/features/auth/LoginPage';
import { DEFAULT_AUTHENTICATED_PATH, LoginSearchSchema } from '@/features/auth/redirect';

const LoginRouteComponent = () => {
  const { redirect: redirectTarget } = Route.useSearch();
  const navigate = useNavigate();

  return (
    <LoginPage
      onLoginSuccess={() => {
        void navigate({ href: redirectTarget ?? DEFAULT_AUTHENTICATED_PATH, replace: true });
      }}
    />
  );
};

export const Route = createFileRoute('/login')({
  validateSearch: LoginSearchSchema,
  staticData: {
    transition: { kind: 'auth' },
  },
  beforeLoad: ({ search }) => redirectAuthenticatedFromLogin(search.redirect),
  component: LoginRouteComponent,
});
