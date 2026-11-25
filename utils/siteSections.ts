export interface SiteSectionIconPaths {
	outline: readonly string[];
	details: readonly string[];
}

export function isSiteSectionActive(currentPath: string, sectionPath: string) {
	return currentPath === sectionPath || currentPath.startsWith(`${sectionPath}/`);
}

export const siteSections = [
	{
		to: '/manga',
		label: '漫画',
		iconPaths: {
			outline: ['M21 17a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h13a1 1 0 0 1 1 1Z'],
			details: ['M3 7v13a1 1 0 0 0 1 1h13', 'M9 14l2.5-3 2.5 2 2.5-3 2.5 4'],
		},
	},
	{
		to: '/novel',
		label: '小说',
		iconPaths: {
			outline: ['M21 18.5c-3-1-6-.5-9 1.5-3-2-6-2.5-9-1.5V5c3-1 6-.5 9 1.5C15 4.5 18 4 21 5Z'],
			details: ['M12 6.5V20'],
		},
	},
	{
		to: '/classify',
		label: '分类',
		iconPaths: {
			outline: ['M20 14v6h-6', 'M10 20H4v-6', 'M4 10V4h6', 'M14 4h6v6'],
			details: ['M14 20v-6h6', 'M4 14h6v6', 'M10 4v6H4', 'M20 10h-6V4'],
		},
	},
];

export const settingsSection = {
	to: '/setting',
	label: '设置',
	iconPaths: {
		outline: ['M10 3h4l.5 2.5 1.7 1 2.4-.8 2 3.5-1.9 1.7v2.2l1.9 1.7-2 3.5-2.4-.8-1.7 1L14 21h-4l-.5-2.5-1.7-1-2.4.8-2-3.5 1.9-1.7v-2.2L3.4 9.2l2-3.5 2.4.8 1.7-1L10 3Z'],
		details: ['M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z'],
	},
};
