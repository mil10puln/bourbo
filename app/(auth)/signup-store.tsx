import { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import { Link, router } from 'expo-router';
import { supabase } from '@/lib/supabase';

export default function SignupStoreScreen() {
  const [displayName, setDisplayName] = useState('');
  const [storeName, setStoreName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignup() {
    if (!displayName || !storeName || !email || !password) {
      setError('Please fill in all fields.');
      return;
    }
    setLoading(true);
    setError(null);

    const { error: authError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { display_name: displayName, store_name: storeName, role: 'store' },
      },
    });

    setLoading(false);

    if (authError) {
      setError(authError.message);
      return;
    }

    router.replace('/(store)/');
  }

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-white"
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        <View className="flex-1 justify-center px-6 py-12">
          <Text className="text-3xl font-bold text-gray-900 mb-2">Register your store</Text>
          <Text className="text-base text-gray-500 mb-8">
            Start selling surplus inventory on Burbo
          </Text>

          {error && (
            <View className="bg-red-50 border border-red-200 rounded-lg p-3 mb-4">
              <Text className="text-red-600 text-sm">{error}</Text>
            </View>
          )}

          <TextInput
            className="border border-gray-200 rounded-xl px-4 py-3 mb-3 text-base text-gray-900"
            placeholder="Your name"
            placeholderTextColor="#9ca3af"
            value={displayName}
            onChangeText={setDisplayName}
            autoCapitalize="words"
            autoComplete="name"
          />

          <TextInput
            className="border border-gray-200 rounded-xl px-4 py-3 mb-3 text-base text-gray-900"
            placeholder="Store name"
            placeholderTextColor="#9ca3af"
            value={storeName}
            onChangeText={setStoreName}
            autoCapitalize="words"
          />

          <TextInput
            className="border border-gray-200 rounded-xl px-4 py-3 mb-3 text-base text-gray-900"
            placeholder="Email address"
            placeholderTextColor="#9ca3af"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
          />

          <TextInput
            className="border border-gray-200 rounded-xl px-4 py-3 mb-6 text-base text-gray-900"
            placeholder="Password"
            placeholderTextColor="#9ca3af"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="new-password"
          />

          <TouchableOpacity
            className="bg-indigo-600 rounded-xl py-4 items-center mb-4"
            onPress={handleSignup}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text className="text-white font-semibold text-base">Register store</Text>
            )}
          </TouchableOpacity>

          <View className="flex-row justify-center gap-1 mt-2">
            <Text className="text-gray-500">Already have an account?</Text>
            <Link href="/(auth)/login" className="text-indigo-600 font-semibold">
              Sign in
            </Link>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
