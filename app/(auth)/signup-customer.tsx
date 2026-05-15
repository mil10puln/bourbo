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
import { StatusBar } from 'expo-status-bar';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { supabase } from '@/lib/supabase';
import { signInWithOAuthProvider } from '@/lib/oauth';

const ACCENT = '#F5C842';

const SAMPLE_BOTTLES = [
  { name: 'Buffalo Trace', price: '$28' },
  { name: 'Woodford Reserve', price: '$44' },
  { name: "Angel's Envy", price: '$52' },
];

function BurboLogo({ size = 88 }: { size?: number }) {
  return (
    <View className="items-center justify-center" style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 88 88">
        <Circle cx="44" cy="44" r="44" fill={ACCENT} />
        <Path
          d="M44 20 L47 20 L47 29 C51 31 55 35 55 41 L55 61 C55 66 51 69 44 69 C37 69 33 66 33 61 L33 41 C33 35 37 31 41 29 L41 20 Z"
          fill="#B45309"
        />
        <Rect x="39" y="14" width="10" height="12" rx="2" fill="#D97706" />
        <Path
          d="M36 41 L52 41"
          stroke="#FCD34D"
          strokeWidth="2"
          strokeLinecap="round"
          opacity={0.5}
          fill="none"
        />
      </Svg>
    </View>
  );
}

export default function SignupCustomerScreen() {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<'apple' | 'google' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleOAuth(provider: 'apple' | 'google') {
    setError(null);
    setOauthLoading(provider);
    const { error: oauthError } = await signInWithOAuthProvider(provider);
    setOauthLoading(null);
    if (oauthError) {
      setError(oauthError.message);
      return;
    }
    router.replace('/location-setup');
  }

  async function handleSignup() {
    if (!fullName.trim() || !email.trim() || !password) {
      setError('Please fill in full name, email, and password.');
      return;
    }
    setLoading(true);
    setError(null);

    const { data, error: authError } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          full_name: fullName.trim(),
          role: 'customer',
        },
      },
    });

    if (authError) {
      setLoading(false);
      setError(authError.message);
      return;
    }

    if (!data.user) {
      setLoading(false);
      setError('Could not create account. Try again.');
      return;
    }

    // public.users row is inserted by the on_auth_user_created trigger with role customer.
    if (data.session) {
      const { error: profileError } = await supabase
        .from('users')
        .update({
          phone: phone.trim() || null,
          full_name: fullName.trim(),
          role: 'customer',
        })
        .eq('id', data.user.id);

      setLoading(false);

      if (profileError) {
        setError(profileError.message);
        return;
      }

      router.replace('/location-setup');
      return;
    }

    setLoading(false);
    setError(
      'Account created. Confirm your email from your inbox, then sign in to finish setup.'
    );
  }

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-black"
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <StatusBar style="light" />
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View className="bg-black px-6 pt-4 pb-8">
          <View className="items-center mt-4 mb-6">
            <BurboLogo />
            <Text className="text-white text-2xl font-bold text-center mt-6 px-2">
              Claim your first bottle today
            </Text>
          </View>

          <Text className="text-white/60 text-xs font-semibold uppercase tracking-wide mb-3">
            Nearby right now
          </Text>
          <View className="gap-3 mb-8">
            {SAMPLE_BOTTLES.map((b) => (
              <View
                key={b.name}
                className="rounded-2xl border border-white/15 bg-white/5 px-4 py-3 flex-row items-center justify-between"
              >
                <View className="flex-1 mr-3">
                  <Text className="text-white font-semibold text-base">{b.name}</Text>
                  <Text className="text-[#F5C842] text-sm mt-0.5">within 5 miles</Text>
                </View>
                <Text className="text-white font-bold text-lg">{b.price}</Text>
              </View>
            ))}
          </View>

          <TouchableOpacity
            className="bg-white rounded-2xl py-3.5 px-4 flex-row items-center justify-center mb-3 active:opacity-90"
            onPress={() => handleOAuth('apple')}
            disabled={oauthLoading !== null || loading}
            activeOpacity={0.85}
          >
            {oauthLoading === 'apple' ? (
              <ActivityIndicator color="#000" />
            ) : (
              <Text className="text-black font-semibold text-base">Continue with Apple</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            className="bg-white rounded-2xl py-3.5 px-4 flex-row items-center justify-center mb-6 active:opacity-90"
            onPress={() => handleOAuth('google')}
            disabled={oauthLoading !== null || loading}
            activeOpacity={0.85}
          >
            {oauthLoading === 'google' ? (
              <ActivityIndicator color="#000" />
            ) : (
              <Text className="text-black font-semibold text-base">Continue with Google</Text>
            )}
          </TouchableOpacity>

          <View className="flex-row items-center gap-3 mb-2">
            <View className="flex-1 h-px bg-white/20" />
            <Text className="text-white/50 text-sm font-medium">or</Text>
            <View className="flex-1 h-px bg-white/20" />
          </View>
        </View>

        <View className="bg-white rounded-t-3xl px-6 pt-8 pb-10 flex-1">
          {error && (
            <View className="bg-red-50 border border-red-200 rounded-xl p-3 mb-5">
              <Text className="text-red-600 text-sm">{error}</Text>
            </View>
          )}

          <Text className="text-gray-900 font-semibold text-sm mb-2">Full name</Text>
          <TextInput
            className="border border-gray-200 rounded-xl px-4 py-3 mb-4 text-base text-gray-900 bg-white"
            placeholder="Jane Cooper"
            placeholderTextColor="#9ca3af"
            value={fullName}
            onChangeText={setFullName}
            autoCapitalize="words"
            autoComplete="name"
          />

          <Text className="text-gray-900 font-semibold text-sm mb-2">Email</Text>
          <TextInput
            className="border border-gray-200 rounded-xl px-4 py-3 mb-4 text-base text-gray-900 bg-white"
            placeholder="you@example.com"
            placeholderTextColor="#9ca3af"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
          />

          <Text className="text-gray-900 font-semibold text-sm mb-2">Phone number</Text>
          <TextInput
            className="border border-gray-200 rounded-xl px-4 py-3 mb-1 text-base text-gray-900 bg-white"
            placeholder="(555) 000-0000"
            placeholderTextColor="#9ca3af"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            autoComplete="tel"
          />
          <Text className="text-gray-400 text-xs mb-4">Used for drop notifications</Text>

          <Text className="text-gray-900 font-semibold text-sm mb-2">Password</Text>
          <TextInput
            className="border border-gray-200 rounded-xl px-4 py-3 mb-6 text-base text-gray-900 bg-white"
            placeholder="Create a password"
            placeholderTextColor="#9ca3af"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="new-password"
          />

          <TouchableOpacity
            className="bg-black rounded-2xl py-4 items-center mb-6 active:opacity-90"
            onPress={handleSignup}
            disabled={loading || oauthLoading !== null}
            activeOpacity={0.85}
          >
            {loading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text className="text-white font-semibold text-base">
                Create account & start claiming
              </Text>
            )}
          </TouchableOpacity>

          <View className="flex-row justify-center flex-wrap gap-1">
            <Text className="text-gray-500 text-base">Already have an account?</Text>
            <Link href="/(auth)/login" className="text-base font-semibold" style={{ color: ACCENT }}>
              Sign in
            </Link>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
