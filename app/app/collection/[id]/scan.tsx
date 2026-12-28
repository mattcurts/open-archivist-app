import { useLocalSearchParams } from 'expo-router';

import ScanScreen from '../../../src/screens/ScanScreen';

export default function ScanRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ScanScreen collectionId={id} />;
}
