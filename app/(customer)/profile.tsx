import { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, Alert, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { supabase } from '@/lib/supabase';
import type { UserProfile } from '@/lib/types';

export default function ProfileScreen() {
  const [profile, setProfile] = useState<Partial<UserProfile> | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchProfile() {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        setProfile({
          id: user.id,
          email: user.email ?? '',
          display_name: user.user_metadata?.display_name ?? '',
          role: user.user_metadata?.role ?? 'customer',
        });
      }
      setLoading(false);
    }
    fetchProfile();
  }, []);

  async function handleSignOut() {
    Alert.alert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          await supabase.auth.signOut();
          router.replace('/(auth)/login');
        },
      },
    ]);
  }

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-gray-50">
        <ActivityIndicator size="large" color="#4f46e5" />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-gray-50">
      <View className="bg-white px-6 pt-14 pb-6 border-b border-gray-100">
        <View className="w-16 h-16 bg-indigo-100 rounded-full items-center justify-center mb-3">
          <Text className="text-2xl">👤</Text>
        </View>
        <Text className="text-xl font-bold text-gray-900">{profile?.display_name ?? 'User'}</Text>
        <Text className="text-sm text-gray-500">{profile?.email}</Text>
      </View>

      <View className="p-6 gap-3">
        <TouchableOpacity className="bg-white rounded-2xl p-4 border border-gray-100 flex-row items-center justify-between">
          <Text className="text-gray-900 font-medium">Edit profile</Text>
          <Text className="text-gray-400">›</Text>
        </TouchableOpacity>

        <TouchableOpacity className="bg-white rounded-2xl p-4 border border-gray-100 flex-row items-center justify-between">
          <Text className="text-gray-900 font-medium">Notification settings</Text>
          <Text className="text-gray-400">›</Text>
        </TouchableOpacity>

        <TouchableOpacity className="bg-white rounded-2xl p-4 border border-gray-100 flex-row items-center justify-between">
          <Text className="text-gray-900 font-medium">Payment methods</Text>
          <Text className="text-gray-400">›</Text>
        </TouchableOpacity>

        <TouchableOpacity
          className="bg-red-50 rounded-2xl p-4 border border-red-100 items-center mt-4"
          onPress={handleSignOut}
        >
          <Text className="text-red-600 font-semibold">Sign out</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
