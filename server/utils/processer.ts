export const isServerRoute = (path: string) => path.startsWith('/api/');

export const isClientRoute = (path: string) => !isServerRoute(path);
