import { useLocalSearchParams } from 'expo-router';

import DoneScreen from '../../../src/screens/DoneScreen';

export default function DoneRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <DoneScreen collectionId={id} />;
}
