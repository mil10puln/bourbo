import { useEffect, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { supabase } from '@/lib/supabase';

interface CustomerSummary {
  id: string;
  display_name: string;
  email: string;
  claim_count: number;
  last_claim_at: string;
}

export default function CustomersScreen() {
  const [customers, setCustomers] = useState<CustomerSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  async function fetchCustomers() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data: store } = await supabase
      .from('stores')
      .select('id')
      .eq('owner_id', user.id)
      .single();

    if (!store) { setLoading(false); setRefreshing(false); return; }

    // Fetch claims with customer profiles
    const { data, error } = await supabase
      .from('claims')
      .select('customer_id, claimed_at, drop:drops!inner(store_id), profile:profiles(display_name, email)')
      .eq('drop.store_id', store.id)
      .order('claimed_at', { ascending: false });

    if (!error && data) {
      // Aggregate by customer
      const map = new Map<string, CustomerSummary>();
      for (const row of data as any[]) {
        const id = row.customer_id;
        if (!map.has(id)) {
          map.set(id, {
            id,
            display_name: row.profile?.display_name ?? 'Customer',
            email: row.profile?.email ?? '',
            claim_count: 1,
            last_claim_at: row.claimed_at,
          });
        } else {
          map.get(id)!.claim_count += 1;
        }
      }
      setCustomers(Array.from(map.values()));
    }

    setLoading(false);
    setRefreshing(false);
  }

  useEffect(() => { fetchCustomers(); }, []);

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
        <Text className="text-2xl font-bold text-gray-900">Customers</Text>
        <Text className="text-sm text-gray-500 mt-1">{customers.length} unique customers</Text>
      </View>

      <FlatList
        data={customers}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchCustomers(); }} />}
        renderItem={({ item }) => (
          <View className="bg-white rounded-2xl p-4 border border-gray-100">
            <View className="flex-row items-center justify-between">
              <View className="w-10 h-10 bg-indigo-100 rounded-full items-center justify-center mr-3">
                <Text className="text-indigo-600 font-bold">
                  {item.display_name.charAt(0).toUpperCase()}
                </Text>
              </View>
              <View className="flex-1">
                <Text className="font-semibold text-gray-900">{item.display_name}</Text>
                <Text className="text-sm text-gray-500">{item.email}</Text>
              </View>
              <View className="bg-indigo-50 px-3 py-1 rounded-full">
                <Text className="text-indigo-600 text-xs font-medium">
                  {item.claim_count} claim{item.claim_count !== 1 ? 's' : ''}
                </Text>
              </View>
            </View>
          </View>
        )}
        ListEmptyComponent={
          <View className="items-center py-20">
            <Text className="text-4xl mb-3">👥</Text>
            <Text className="text-gray-500 text-base">No customers yet</Text>
          </View>
        }
      />
    </View>
  );
}
