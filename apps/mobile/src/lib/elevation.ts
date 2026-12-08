import { Platform, type ViewStyle } from 'react-native';

/**
 * Material elevation on Android, an equivalent soft shadow on iOS, so cards and
 * floating surfaces read with the same depth on both platforms. `level` maps to
 * Android's elevation dp scale.
 */
export function elevation(level: number): ViewStyle {
  if (Platform.OS === 'android') {
    return { elevation: level };
  }
  return {
    shadowColor: '#000',
    shadowOpacity: 0.06 + level * 0.01,
    shadowRadius: level * 1.5,
    shadowOffset: { width: 0, height: Math.max(1, Math.round(level / 2)) },
  };
}
