import { useEffect, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Alert,
} from 'react-native';
import { supabase } from '@/lib/supabase';
import type { Drop } from '@/lib/types';

const STATUS_COLOR: Record<Drop['status'], string> = {
  scheduled: 'bg-yellow-100 text-yellow-700',
  active: 'bg-green-100 text-green-700',
  claimed: 'bg-blue-100 text-blue-700',
  expired: 'bg-gray-100 text-gray-500',
};

export default function DropsScreen() {
  const [drops, setDrops] = useState<Drop[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [storeId, setStoreId] = useState<string | null>(null);

  async function fetchDrops() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data: store } = await supabase
      .from('stores')
      .select('id')
      .eq('owner_id', user.id)
      .single();

    if (!store) { setLoading(false); setRefreshing(false); return; }
    setStoreId(store.id);

    const { data, error } = await supabase
      .from('drops')
      .select('*')
      .eq('store_id', store.id)
      .order('created_at', { ascending: false });

    if (!error && data) setDrops(data as Drop[]);
    setLoading(false);
    setRefreshing(false);
  }

  useEffect(() => { fetchDrops(); }, []);

  async function deleteDrop(id: string) {
    Alert.alert('Delete drop', 'Are you sure you want to delete this drop?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.from('drops').delete().eq('id', id);
          if (!error) setDrops((prev) => prev.filter((d) => d.id !== id));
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
      <View className="bg-white px-6 pt-14 pb-4 border-b border-gray-100 flex-row items-center justify-between">
        <Text className="text-2xl font-bold text-gray-900">Drops</Text>
        <TouchableOpacity className="bg-indigo-600 px-4 py-2 rounded-xl">
          <Text className="text-white font-semibold text-sm">+ New Drop</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={drops}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchDrops(); }} />}
        renderItem={({ item }) => {
          const [bg, txt] = STATUS_COLOR[item.status].split(' ');
          return (
            <View className="bg-white rounded-2xl p-4 border border-gray-100">
              <View className="flex-row justify-between items-start mb-2">
                <Text className="font-semibold text-gray-900 flex-1 mr-2">{item.title}</Text>
                <View className={`${bg} px-2 py-1 rounded-full`}>
                  <Text className={`${txt} text-xs font-medium capitalize`}>{item.status}</Text>
                </View>
              </View>
              <View className="flex-row justify-between mt-2">
                <Text className="text-sm text-gray-500">
                  ${item.drop_price.toFixed(2)} · {item.quantity_remaining}/{item.quantity_total} left
                </Text>
                <TouchableOpacity onPress={() => deleteDrop(item.id)}>
                  <Text className="text-red-500 text-sm">Delete</Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        }}
        ListEmptyComponent={
          <View className="items-center py-20">
            <Text className="text-4xl mb-3">📦</Text>
            <Text className="text-gray-500 text-base">No drops yet</Text>
            <Text className="text-gray-400 text-sm mt-1">Tap "+ New Drop" to create your first drop</Text>
          </View>
        }
      />
    </View>
  );
}
