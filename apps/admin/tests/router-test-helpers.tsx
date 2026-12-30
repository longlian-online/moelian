import { QueryClientProvider } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  stripSearchParams,
} from '@tanstack/react-router';
import type { RouteComponent } from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { domLayout, LazyMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { I18nProvider } from 'react-aria-components';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ADMINS_SEARCH_DEFAULTS, AdminsSearchSchema } from '@/features/admins/search';
import { FEEDBACK_SEARCH_DEFAULTS, FeedbackSearchSchema } from '@/features/feedback/search';
import { OVERVIEW_SEARCH_DEFAULTS, OverviewSearchSchema } from '@/features/overview/search';
import { RATE_LIMIT_SEARCH_DEFAULTS, RateLimitSearchSchema } from '@/features/rate-limits/search';
import {
  RECOMMENDATION_SEARCH_DEFAULTS,
  RecommendationSearchSchema,
} from '@/features/recommendations/search';
import { TAGS_SEARCH_DEFAULTS, TagsSearchSchema } from '@/features/tags/search';
import {
  WORK_STUDIO_SEARCH_DEFAULTS,
  WORKS_LIST_SEARCH_DEFAULTS,
  WorksListSearchSchema,
  WorkStudioSearchSchema,
} from '@/features/works/search';
import { queryClient as defaultQueryClient } from '@/lib/query-client';

type AdminRouteKey =
  | 'overview'
  | 'works'
  | 'workCreate'
  | 'workStudio'
  | 'tags'
  | 'recommendations'
  | 'featured'
  | 'feedback'
  | 'admins'
  | 'rateLimits';

export interface RenderAdminPageOptions {
  route: AdminRouteKey;
  component: RouteComponent;
  initialUrl: string;
  queryClient?: QueryClient;
}

const createRouteStub = (testId: string, label: string): RouteComponent => {
  const Stub = () => <div data-testid={testId}>{label}</div>;
  return Stub;
};

export const renderAdminPage = ({
  route,
  component,
  initialUrl,
  queryClient = defaultQueryClient,
}: RenderAdminPageOptions) => {
  const rootRoute = createRootRoute({
    component: () => (
      <I18nProvider locale="zh-CN">
        <QueryClientProvider client={queryClient}>
          <LazyMotion features={domLayout} strict>
            <Outlet />
            <ConfirmDialog />
          </LazyMotion>
        </QueryClientProvider>
      </I18nProvider>
    ),
  });

  const authLayoutRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: '/_authenticated',
    component: Outlet,
  });

  const overviewRoute = createRoute({
    getParentRoute: () => authLayoutRoute,
    path: '/',
    validateSearch: OverviewSearchSchema,
    search: {
      middlewares: [stripSearchParams(OVERVIEW_SEARCH_DEFAULTS)],
    },
    component: route === 'overview' ? component : createRouteStub('route-stub-overview', '概览页'),
  });

  const worksIndexRoute = createRoute({
    getParentRoute: () => authLayoutRoute,
    path: '/works/',
    validateSearch: WorksListSearchSchema,
    search: {
      middlewares: [stripSearchParams(WORKS_LIST_SEARCH_DEFAULTS)],
    },
    component: route === 'works' ? component : createRouteStub('route-stub-works', '书库页'),
  });

  const workCreateRoute = createRoute({
    getParentRoute: () => authLayoutRoute,
    path: '/works/new',
    component:
      route === 'workCreate' ? component : createRouteStub('route-stub-work-create', '新建作品页'),
  });

  const workStudioRoute = createRoute({
    getParentRoute: () => authLayoutRoute,
    path: '/works/$workId',
    validateSearch: WorkStudioSearchSchema,
    search: {
      middlewares: [stripSearchParams(WORK_STUDIO_SEARCH_DEFAULTS)],
    },
    component:
      route === 'workStudio' ? component : createRouteStub('route-stub-work-studio', '工作室页'),
  });

  const tagsRoute = createRoute({
    getParentRoute: () => authLayoutRoute,
    path: '/tags',
    validateSearch: TagsSearchSchema,
    search: {
      middlewares: [stripSearchParams(TAGS_SEARCH_DEFAULTS)],
    },
    component: route === 'tags' ? component : createRouteStub('route-stub-tags', '标签页'),
  });

  const recommendationsRoute = createRoute({
    getParentRoute: () => authLayoutRoute,
    path: '/recommendations',
    validateSearch: RecommendationSearchSchema,
    search: {
      middlewares: [stripSearchParams(RECOMMENDATION_SEARCH_DEFAULTS)],
    },
    component:
      route === 'recommendations'
        ? component
        : createRouteStub('route-stub-recommendations', '推荐配置页'),
  });

  const featuredRoute = createRoute({
    getParentRoute: () => authLayoutRoute,
    path: '/featured',
    component: route === 'featured' ? component : createRouteStub('route-stub-featured', '精选页'),
  });

  const feedbackRoute = createRoute({
    getParentRoute: () => authLayoutRoute,
    path: '/feedback',
    validateSearch: FeedbackSearchSchema,
    search: {
      middlewares: [stripSearchParams(FEEDBACK_SEARCH_DEFAULTS)],
    },
    component:
      route === 'feedback' ? component : createRouteStub('route-stub-feedback', '读者来信页'),
  });

  const adminsRoute = createRoute({
    getParentRoute: () => authLayoutRoute,
    path: '/admins',
    validateSearch: AdminsSearchSchema,
    search: {
      middlewares: [stripSearchParams(ADMINS_SEARCH_DEFAULTS)],
    },
    component: route === 'admins' ? component : createRouteStub('route-stub-admins', '成员页'),
  });

  const rateLimitsRoute = createRoute({
    getParentRoute: () => authLayoutRoute,
    path: '/rate-limits',
    validateSearch: RateLimitSearchSchema,
    search: {
      middlewares: [stripSearchParams(RATE_LIMIT_SEARCH_DEFAULTS)],
    },
    component:
      route === 'rateLimits' ? component : createRouteStub('route-stub-rate-limits', '访问防护页'),
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      authLayoutRoute.addChildren([
        overviewRoute,
        worksIndexRoute,
        workCreateRoute,
        workStudioRoute,
        tagsRoute,
        recommendationsRoute,
        featuredRoute,
        feedbackRoute,
        adminsRoute,
        rateLimitsRoute,
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [initialUrl] }),
  });

  const renderResult = render(<RouterProvider router={router} />);
  return { ...renderResult, router };
};

export const renderWithAppRouter = (node: ReactNode, initialUrl = '/') => {
  const rootRoute = createRootRoute({
    component: () => (
      <I18nProvider locale="zh-CN">
        <LazyMotion features={domLayout} strict>
          {node}
        </LazyMotion>
      </I18nProvider>
    ),
  });

  const childPaths = [
    '/',
    '/works',
    '/tags',
    '/recommendations',
    '/featured',
    '/feedback',
    '/admins',
    '/rate-limits',
  ] as const;
  const childRoutes = childPaths.map((path) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      component: () => null,
    }),
  );

  const router = createRouter({
    routeTree: rootRoute.addChildren(childRoutes),
    history: createMemoryHistory({ initialEntries: [initialUrl] }),
  });

  const renderResult = render(<RouterProvider router={router} />);
  return { ...renderResult, router };
};
