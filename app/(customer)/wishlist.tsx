import { useEffect, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  ActivityIndicator,
  TouchableOpacity,
  RefreshControl,
  Alert,
} from 'react-native';
import { supabase } from '@/lib/supabase';
import type { WishlistItem } from '@/lib/types';

export default function WishlistScreen() {
  const [items, setItems] = useState<WishlistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  async function fetchWishlist() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data, error } = await supabase
      .from('wishlist')
      .select('*, store:stores(*)')
      .eq('customer_id', user.id)
      .order('created_at', { ascending: false });

    if (!error && data) setItems(data as WishlistItem[]);
    setLoading(false);
    setRefreshing(false);
  }

  async function removeFromWishlist(id: string) {
    const { error } = await supabase.from('wishlist').delete().eq('id', id);
    if (!error) setItems((prev) => prev.filter((i) => i.id !== id));
    else Alert.alert('Error', 'Could not remove item.');
  }

  useEffect(() => { fetchWishlist(); }, []);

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
        <Text className="text-2xl font-bold text-gray-900">Wishlist</Text>
        <Text className="text-sm text-gray-500 mt-1">Stores you're following</Text>
      </View>

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchWishlist(); }} />}
        renderItem={({ item }) => (
          <View className="bg-white rounded-2xl p-4 border border-gray-100 flex-row items-center">
            <View className="flex-1">
              <Text className="font-semibold text-gray-900">{item.store?.name ?? 'Store'}</Text>
              <Text className="text-sm text-gray-500">{item.store?.address}</Text>
            </View>
            <TouchableOpacity
              onPress={() => removeFromWishlist(item.id)}
              className="p-2"
            >
              <Text className="text-red-500">Remove</Text>
            </TouchableOpacity>
          </View>
        )}
        ListEmptyComponent={
          <View className="items-center py-20">
            <Text className="text-4xl mb-3">❤️</Text>
            <Text className="text-gray-500 text-base">Your wishlist is empty</Text>
            <Text className="text-gray-400 text-sm mt-1">Follow stores to get notified of drops</Text>
          </View>
        }
      />
    </View>
  );
}
