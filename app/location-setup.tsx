import { useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import * as Location from 'expo-location';
import { SafeAreaView } from 'react-native-safe-area-context';
import { supabase } from '@/lib/supabase';

export default function LocationSetupScreen() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function useMyLocation() {
    setLoading(true);
    setError(null);

    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      setError('Location access helps us show bottles near you. You can enable it in Settings.');
      setLoading(false);
      return;
    }

    const pos = await Location.getCurrentPositionAsync({});

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setError('You are not signed in.');
      setLoading(false);
      return;
    }

    const { error: upErr } = await supabase
      .from('users')
      .update({
        location_lat: pos.coords.latitude,
        location_lng: pos.coords.longitude,
      })
      .eq('id', user.id);

    setLoading(false);

    if (upErr) {
      setError(upErr.message);
      return;
    }

    router.replace('/(customer)/');
  }

  function skipForNow() {
    router.replace('/(customer)/');
  }

  return (
    <SafeAreaView className="flex-1 bg-white px-6">
      <View className="flex-1 justify-center">
        <Text className="text-3xl font-bold text-gray-900 mb-2">Where are you?</Text>
        <Text className="text-base text-gray-500 mb-10">
          We use your location to show drops and bottles in your area. We never sell your data.
        </Text>

        {error && (
          <View className="bg-red-50 border border-red-200 rounded-xl p-3 mb-6">
            <Text className="text-red-600 text-sm">{error}</Text>
          </View>
        )}

        <TouchableOpacity
          className="bg-black rounded-xl py-4 items-center mb-3"
          onPress={useMyLocation}
          disabled={loading}
          activeOpacity={0.85}
        >
          {loading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text className="text-white font-semibold text-base">Use my current location</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity onPress={skipForNow} disabled={loading} className="py-3 items-center">
          <Text className="text-gray-500 text-base">Skip for now</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}
