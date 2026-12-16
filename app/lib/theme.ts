import { useColorScheme } from 'react-native';

const light = { ground: '#F2F2F5', card: '#FFFFFF', ink: '#111113', soft: '#6E6E76', faint: '#E4E4E9', mine: '#111113', onMine: '#FFFFFF', good: '#1F8A4C', bad: '#C8372D' };
const dark = { ground: '#000000', card: '#1C1C1F', ink: '#F5F5F7', soft: '#9A9AA3', faint: '#2C2C31', mine: '#F5F5F7', onMine: '#111113', good: '#42C77A', bad: '#FF6A5E' };

export type Theme = typeof light;
export const useTheme = (): Theme => (useColorScheme() === 'dark' ? dark : light);
