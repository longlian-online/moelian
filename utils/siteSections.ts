export interface SiteSectionIconPaths {
	outline: readonly string[];
	details: readonly string[];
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
