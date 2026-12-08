import { Redirect } from 'expo-router';
import { useAuth } from '@nevarro/hooks';
import { ActivityIndicator, View } from 'react-native';
import { BRAND_BG } from '../src/lib/theme';

export default function Index() {
  const { isAuthenticated, isLoading } = useAuth();
  if (isLoading) {
    return (
      <View
        style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: BRAND_BG }}
      >
        <ActivityIndicator />
      </View>
    );
  }
  return <Redirect href={isAuthenticated ? '/(app)' : '/(auth)/login'} />;
}
