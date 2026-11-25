export function useCompactNavigation() {
	const { isMobile } = useDevice();
	return useState('compact-navigation', () => isMobile);
}
