import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { setNickname } from '../identity/nickname';

type Props = {
  onSaved: (nickname: string) => void;
};

export default function NicknameScreen({ onSaved }: Props) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleContinue = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    try {
      await setNickname(trimmed);
      onSaved(trimmed);
    } catch {
      setError("Couldn't save your nickname - please try again.");
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>What should we call you?</Text>
      <Text style={styles.subtitle}>
        This shows up as who scanned or created each page and collection.
      </Text>
      <TextInput
        style={styles.input}
        value={name}
        onChangeText={setName}
        placeholder="Nickname"
        autoFocus
        maxLength={100}
        returnKeyType="done"
        onSubmitEditing={handleContinue}
        testID="nickname-input"
      />
      {error && (
        <Text style={styles.error} testID="nickname-error">
          {error}
        </Text>
      )}
      <Pressable
        style={[styles.button, !name.trim() && styles.buttonDisabled]}
        onPress={handleContinue}
        disabled={!name.trim()}
        accessibilityRole="button"
        accessibilityLabel="Continue"
        accessibilityState={{ disabled: !name.trim() }}
        testID="nickname-continue"
      >
        <Text style={styles.buttonText}>Continue</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
    textAlign: 'center',
  },
  subtitle: {
    marginTop: 8,
    fontSize: 14,
    color: '#666',
    textAlign: 'center',
  },
  input: {
    marginTop: 24,
    width: '100%',
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
  },
  button: {
    marginTop: 16,
    backgroundColor: '#1D76DB',
    borderRadius: 8,
    paddingVertical: 12,
    paddingHorizontal: 32,
  },
  buttonDisabled: {
    opacity: 0.4,
  },
  buttonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  error: {
    marginTop: 12,
    fontSize: 14,
    color: '#D93025',
    textAlign: 'center',
  },
});
