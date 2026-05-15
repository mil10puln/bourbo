import { useEffect, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  ActivityIndicator,
  TouchableOpacity,
  Modal,
  RefreshControl,
} from 'react-native';
import { supabase } from '@/lib/supabase';
import type { Claim } from '@/lib/types';

const STATUS_STYLES: Record<Claim['status'], { label: string; bg: string; text: string }> = {
  pending: { label: 'Pending payment', bg: 'bg-yellow-100', text: 'text-yellow-700' },
  paid: { label: 'Ready to pick up', bg: 'bg-blue-100', text: 'text-blue-700' },
  ready: { label: 'Ready', bg: 'bg-indigo-100', text: 'text-indigo-700' },
  picked_up: { label: 'Picked up', bg: 'bg-green-100', text: 'text-green-700' },
  expired: { label: 'Expired', bg: 'bg-gray-100', text: 'text-gray-500' },
};

export default function ClaimsScreen() {
  const [claims, setClaims] = useState<Claim[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedQr, setSelectedQr] = useState<string | null>(null);

  async function fetchClaims() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data, error } = await supabase
      .from('claims')
      .select('*, drop:drops(*, store:stores(*))')
      .eq('customer_id', user.id)
      .order('claimed_at', { ascending: false });

    if (!error && data) setClaims(data as Claim[]);
    setLoading(false);
    setRefreshing(false);
  }

  useEffect(() => { fetchClaims(); }, []);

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
        <Text className="text-2xl font-bold text-gray-900">My Claims</Text>
      </View>

      <FlatList
        data={claims}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchClaims(); }} />}
        renderItem={({ item }) => {
          const style = STATUS_STYLES[item.status];
          return (
            <View className="bg-white rounded-2xl p-4 border border-gray-100">
              <View className="flex-row justify-between items-start mb-2">
                <Text className="font-semibold text-gray-900 flex-1 mr-2">
                  {item.drop?.title ?? 'Drop'}
                </Text>
                <View className={`px-2 py-1 rounded-full ${style.bg}`}>
                  <Text className={`text-xs font-medium ${style.text}`}>{style.label}</Text>
                </View>
              </View>
              {item.drop?.store && (
                <Text className="text-sm text-gray-500 mb-3">{item.drop.store.name}</Text>
              )}
              {(item.status === 'paid' || item.status === 'ready') && (
                <TouchableOpacity
                  className="bg-indigo-600 rounded-xl py-2 items-center"
                  onPress={() => setSelectedQr(item.qr_code)}
                >
                  <Text className="text-white font-medium text-sm">Show QR Code</Text>
                </TouchableOpacity>
              )}
            </View>
          );
        }}
        ListEmptyComponent={
          <View className="items-center py-20">
            <Text className="text-4xl mb-3">🎟️</Text>
            <Text className="text-gray-500 text-base">No claims yet</Text>
          </View>
        }
      />

      <Modal visible={!!selectedQr} transparent animationType="fade">
        <TouchableOpacity
          className="flex-1 bg-black/60 items-center justify-center"
          onPress={() => setSelectedQr(null)}
          activeOpacity={1}
        >
          <View className="bg-white rounded-3xl p-8 mx-6 items-center">
            <Text className="text-lg font-bold text-gray-900 mb-4">Your QR Code</Text>
            <Text className="text-xs text-gray-400 font-mono mb-4">{selectedQr}</Text>
            <Text className="text-sm text-gray-500 text-center">
              Show this to the store for pickup
            </Text>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}
