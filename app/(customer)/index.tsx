import { useEffect, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { router } from 'expo-router';
import { supabase } from '@/lib/supabase';
import type { Drop } from '@/lib/types';

export default function CustomerHomeScreen() {
  const [drops, setDrops] = useState<Drop[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  async function fetchDrops() {
    const { data, error } = await supabase
      .from('drops')
      .select('*, store:stores(*)')
      .eq('status', 'active')
      .order('available_from', { ascending: true });

    if (!error && data) setDrops(data as Drop[]);
    setLoading(false);
    setRefreshing(false);
  }

  useEffect(() => { fetchDrops(); }, []);

  function onRefresh() {
    setRefreshing(true);
    fetchDrops();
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
      <View className="bg-white px-6 pt-14 pb-4 border-b border-gray-100">
        <Text className="text-2xl font-bold text-gray-900">Today's Drops</Text>
        <Text className="text-sm text-gray-500 mt-1">Fresh deals from local stores</Text>
      </View>

      <FlatList
        data={drops}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        renderItem={({ item }) => <DropCard drop={item} />}
        ListEmptyComponent={
          <View className="items-center py-20">
            <Text className="text-4xl mb-3">📦</Text>
            <Text className="text-gray-500 text-base">No active drops right now</Text>
            <Text className="text-gray-400 text-sm mt-1">Check back soon!</Text>
          </View>
        }
      />
    </View>
  );
}

function DropCard({ drop }: { drop: Drop }) {
  const discount = Math.round(
    ((drop.original_price - drop.drop_price) / drop.original_price) * 100
  );

  return (
    <TouchableOpacity
      className="bg-white rounded-2xl overflow-hidden shadow-sm border border-gray-100"
      onPress={() => router.push(`/(customer)/drop/${drop.id}`)}
      activeOpacity={0.8}
    >
      {drop.image_url && (
        <Image source={{ uri: drop.image_url }} className="w-full h-48" resizeMode="cover" />
      )}
      <View className="p-4">
        <View className="flex-row items-start justify-between mb-1">
          <Text className="text-base font-semibold text-gray-900 flex-1 mr-2">{drop.title}</Text>
          <View className="bg-green-100 px-2 py-1 rounded-full">
            <Text className="text-green-700 text-xs font-bold">-{discount}%</Text>
          </View>
        </View>

        {drop.store && (
          <Text className="text-sm text-gray-500 mb-3">{drop.store.name}</Text>
        )}

        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-2">
            <Text className="text-xl font-bold text-indigo-600">
              ${drop.drop_price.toFixed(2)}
            </Text>
            <Text className="text-sm text-gray-400 line-through">
              ${drop.original_price.toFixed(2)}
            </Text>
          </View>
          <Text className="text-xs text-gray-400">
            {drop.quantity_remaining} left
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}
