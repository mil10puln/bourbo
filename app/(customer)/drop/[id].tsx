import { useEffect, useState } from 'react';
import {
  View,
  Text,
  Image,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { useStripe } from '@stripe/stripe-react-native';
import { supabase } from '@/lib/supabase';
import { fetchPaymentIntentClientSecret } from '@/lib/stripe';
import type { Drop } from '@/lib/types';

export default function DropDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { initPaymentSheet, presentPaymentSheet } = useStripe();
  const [drop, setDrop] = useState<Drop | null>(null);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);

  useEffect(() => {
    async function fetchDrop() {
      const { data, error } = await supabase
        .from('drops')
        .select('*, store:stores(*)')
        .eq('id', id)
        .single();

      if (!error && data) setDrop(data as Drop);
      setLoading(false);
    }
    fetchDrop();
  }, [id]);

  async function handleClaim() {
    if (!drop) return;
    setPaying(true);

    try {
      const clientSecret = await fetchPaymentIntentClientSecret(
        Math.round(drop.drop_price * 100)
      );

      const { error: initError } = await initPaymentSheet({
        paymentIntentClientSecret: clientSecret,
        merchantDisplayName: drop.store?.name ?? 'Burbo',
      });

      if (initError) throw new Error(initError.message);

      const { error: payError } = await presentPaymentSheet();
      if (payError) throw new Error(payError.message);

      Alert.alert('Claimed!', 'Your drop has been reserved. Check My Claims for your QR code.');
      router.replace('/(customer)/claims');
    } catch (err) {
      Alert.alert('Payment failed', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setPaying(false);
    }
  }

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-white">
        <ActivityIndicator size="large" color="#4f46e5" />
      </View>
    );
  }

  if (!drop) {
    return (
      <View className="flex-1 items-center justify-center bg-white">
        <Text className="text-gray-500">Drop not found.</Text>
      </View>
    );
  }

  const discount = Math.round(
    ((drop.original_price - drop.drop_price) / drop.original_price) * 100
  );

  return (
    <View className="flex-1 bg-white">
      <ScrollView className="flex-1">
        {drop.image_url && (
          <Image source={{ uri: drop.image_url }} className="w-full h-72" resizeMode="cover" />
        )}

        <TouchableOpacity
          className="absolute top-14 left-4 bg-black/40 rounded-full w-10 h-10 items-center justify-center"
          onPress={() => router.back()}
        >
          <Text className="text-white text-lg">←</Text>
        </TouchableOpacity>

        <View className="p-6">
          <View className="flex-row items-start justify-between mb-2">
            <Text className="text-2xl font-bold text-gray-900 flex-1 mr-3">{drop.title}</Text>
            <View className="bg-green-100 px-3 py-1 rounded-full">
              <Text className="text-green-700 font-bold">-{discount}%</Text>
            </View>
          </View>

          {drop.store && (
            <Text className="text-base text-gray-500 mb-4">{drop.store.name}</Text>
          )}

          {drop.description && (
            <Text className="text-gray-600 leading-6 mb-6">{drop.description}</Text>
          )}

          <View className="bg-gray-50 rounded-2xl p-4 mb-6 gap-3">
            <View className="flex-row justify-between">
              <Text className="text-gray-500">Original price</Text>
              <Text className="text-gray-400 line-through">${drop.original_price.toFixed(2)}</Text>
            </View>
            <View className="flex-row justify-between">
              <Text className="text-gray-500">Drop price</Text>
              <Text className="text-indigo-600 font-bold text-lg">${drop.drop_price.toFixed(2)}</Text>
            </View>
            <View className="flex-row justify-between">
              <Text className="text-gray-500">Remaining</Text>
              <Text className="text-gray-900 font-medium">{drop.quantity_remaining}</Text>
            </View>
            <View className="flex-row justify-between">
              <Text className="text-gray-500">Pick up by</Text>
              <Text className="text-gray-900 font-medium">
                {new Date(drop.pickup_deadline).toLocaleDateString()}
              </Text>
            </View>
          </View>
        </View>
      </ScrollView>

      <View className="px-6 pb-10 pt-4 border-t border-gray-100">
        <TouchableOpacity
          className={`rounded-2xl py-4 items-center ${
            drop.quantity_remaining === 0 || paying ? 'bg-gray-300' : 'bg-indigo-600'
          }`}
          onPress={handleClaim}
          disabled={drop.quantity_remaining === 0 || paying}
        >
          {paying ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text className="text-white font-bold text-base">
              {drop.quantity_remaining === 0 ? 'Sold out' : `Claim for $${drop.drop_price.toFixed(2)}`}
            </Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}
