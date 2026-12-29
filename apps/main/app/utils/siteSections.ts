export interface SiteSectionIconPaths {
  outline: ReadonlyArray<string>;
  accents?: ReadonlyArray<string>;
  details: ReadonlyArray<string>;
}

export interface SiteSection {
  to: string;
  label: string;
  iconPaths: SiteSectionIconPaths;
}

export const isSiteSectionActive = (
  currentPath: string,
  sectionTo: string,
  options?: { queryTab?: unknown },
) => {
  const queryIndex = sectionTo.indexOf('?');
  if (queryIndex !== -1) {
    const sectionPath = sectionTo.slice(0, queryIndex);
    const targetTab = new URLSearchParams(sectionTo.slice(queryIndex + 1)).get('tab');
    return currentPath === sectionPath && options?.queryTab === targetTab;
  }
  if (sectionTo === '/') {
    return currentPath === '/';
  }
  if (sectionTo === '/shelf' && options !== undefined) {
    return currentPath === '/shelf' && options.queryTab !== 'history';
  }
  return currentPath === sectionTo || currentPath.startsWith(`${sectionTo}/`);
};

export const classifySection: SiteSection = {
  to: '/classify',
  label: '分类',
  iconPaths: {
    outline: [
      'M5 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z',
      'M15 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z',
      'M5 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Z',
      'M15 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Z',
    ],
    details: [],
  },
};

export const siteSections: ReadonlyArray<SiteSection> = [
  {
    to: '/',
    label: '首页',
    iconPaths: {
      outline: ['M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z'],
      details: ['M9 21v-7h6v7'],
    },
  },
  {
    to: '/manga',
    label: '漫画',
    iconPaths: {
      outline: ['M21 17a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h13a1 1 0 0 1 1 1Z'],
      accents: ['M3 7v13a1 1 0 0 0 1 1h13'],
      details: ['M9 14l2.5-3 2.5 2 2.5-3 2.5 4'],
    },
  },
  {
    to: '/novel',
    label: '小说',
    iconPaths: {
      outline: ['M21 18.5c-3-1-6-.5-9 1.5-3-2-6-2.5-9-1.5V5c3-1 6-.5 9 1.5C15 4.5 18 4 21 5Z'],
      details: ['M12 6.5V19.2'],
    },
  },
  {
    to: '/shelf',
    label: '书架',
    iconPaths: {
      outline: [
        'M4.3 4.5h1.9a.8.8 0 0 1 .8.8V19H3.5V5.3a.8.8 0 0 1 .8-.8Z',
        'M9.8 6.5h1.9a.8.8 0 0 1 .8.8V19H9V7.3a.8.8 0 0 1 .8-.8Z',
        'M13.8 6.8l3.4-.8 2.8 12.2-3.4.8Z',
      ],
      accents: ['M2.5 19.5h19'],
      details: ['M4.8 8.5h.9', 'M10.3 10.5h.9'],
    },
  },
];

const contactSection: SiteSection = {
  to: '/contact',
  label: '反馈',
  iconPaths: {
    outline: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z'],
    details: ['M8 9h8', 'M8 13h5'],
  },
};

export const desktopNavSections: ReadonlyArray<SiteSection> = [
  ...siteSections.slice(0, 3),
  classifySection,
  ...siteSections.slice(3),
  contactSection,
];
