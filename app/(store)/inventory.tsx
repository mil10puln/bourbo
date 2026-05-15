import { useEffect, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  ActivityIndicator,
  RefreshControl,
  TouchableOpacity,
  Alert,
} from 'react-native';
import { supabase } from '@/lib/supabase';
import type { InventoryItem } from '@/lib/types';

export default function InventoryScreen() {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  async function fetchInventory() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data: store } = await supabase
      .from('stores')
      .select('id')
      .eq('owner_id', user.id)
      .single();

    if (!store) { setLoading(false); setRefreshing(false); return; }

    const { data, error } = await supabase
      .from('inventory')
      .select('*')
      .eq('store_id', store.id)
      .order('created_at', { ascending: false });

    if (!error && data) setItems(data as InventoryItem[]);
    setLoading(false);
    setRefreshing(false);
  }

  useEffect(() => { fetchInventory(); }, []);

  async function deleteItem(id: string) {
    Alert.alert('Delete item', 'Remove this item from inventory?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.from('inventory').delete().eq('id', id);
          if (!error) setItems((prev) => prev.filter((i) => i.id !== id));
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
        <Text className="text-2xl font-bold text-gray-900">Inventory</Text>
        <TouchableOpacity className="bg-indigo-600 px-4 py-2 rounded-xl">
          <Text className="text-white font-semibold text-sm">+ Add Item</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchInventory(); }} />}
        renderItem={({ item }) => (
          <View className="bg-white rounded-2xl p-4 border border-gray-100">
            <View className="flex-row justify-between items-start">
              <View className="flex-1 mr-3">
                <Text className="font-semibold text-gray-900">{item.name}</Text>
                {item.sku && <Text className="text-xs text-gray-400 mt-0.5">SKU: {item.sku}</Text>}
                {item.description && (
                  <Text className="text-sm text-gray-500 mt-1" numberOfLines={2}>
                    {item.description}
                  </Text>
                )}
              </View>
              <TouchableOpacity onPress={() => deleteItem(item.id)}>
                <Text className="text-red-500 text-sm">Delete</Text>
              </TouchableOpacity>
            </View>
            <View className="flex-row justify-between mt-3">
              <Text className="text-sm text-gray-500">Qty: {item.quantity}</Text>
              <Text className="text-sm font-medium text-gray-900">
                Cost: ${item.unit_cost.toFixed(2)}
              </Text>
            </View>
          </View>
        )}
        ListEmptyComponent={
          <View className="items-center py-20">
            <Text className="text-4xl mb-3">🗂️</Text>
            <Text className="text-gray-500 text-base">No inventory items</Text>
          </View>
        }
      />
    </View>
  );
}
