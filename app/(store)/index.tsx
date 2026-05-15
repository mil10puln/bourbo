import { useEffect, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, RefreshControl } from 'react-native';
import { supabase } from '@/lib/supabase';

interface DashboardStats {
  activeDrops: number;
  totalClaims: number;
  pendingPickups: number;
  revenue: number;
}

export default function StoreDashboardScreen() {
  const [stats, setStats] = useState<DashboardStats>({
    activeDrops: 0,
    totalClaims: 0,
    pendingPickups: 0,
    revenue: 0,
  });
  const [storeName, setStoreName] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  async function fetchDashboard() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    setStoreName(user.user_metadata?.store_name ?? 'Your Store');

    const { data: store } = await supabase
      .from('stores')
      .select('id')
      .eq('owner_id', user.id)
      .single();

    if (!store) { setLoading(false); setRefreshing(false); return; }

    const [dropsRes, claimsRes] = await Promise.all([
      supabase.from('drops').select('id, status').eq('store_id', store.id),
      supabase.from('claims').select('id, status, drop:drops!inner(store_id)').eq('drop.store_id', store.id),
    ]);

    const drops = dropsRes.data ?? [];
    const claims = claimsRes.data ?? [];

    setStats({
      activeDrops: drops.filter((d) => d.status === 'active').length,
      totalClaims: claims.length,
      pendingPickups: claims.filter((c) => c.status === 'paid' || c.status === 'ready').length,
      revenue: 0, // calculate from payment data
    });

    setLoading(false);
    setRefreshing(false);
  }

  useEffect(() => { fetchDashboard(); }, []);

  if (loading) {
    return (
      <View className="flex-1 items-center justify-center bg-gray-50">
        <ActivityIndicator size="large" color="#4f46e5" />
      </View>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-gray-50"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchDashboard(); }} />}
    >
      <View className="bg-white px-6 pt-14 pb-6 border-b border-gray-100">
        <Text className="text-sm text-gray-500">Welcome back</Text>
        <Text className="text-2xl font-bold text-gray-900">{storeName}</Text>
      </View>

      <View className="p-6">
        <Text className="text-sm font-semibold text-gray-500 uppercase tracking-wider mb-4">
          Overview
        </Text>
        <View className="flex-row flex-wrap gap-4">
          <StatCard label="Active Drops" value={stats.activeDrops} color="bg-indigo-50" textColor="text-indigo-600" />
          <StatCard label="Total Claims" value={stats.totalClaims} color="bg-blue-50" textColor="text-blue-600" />
          <StatCard label="Pending Pickups" value={stats.pendingPickups} color="bg-orange-50" textColor="text-orange-600" />
          <StatCard label="Revenue" value={`$${stats.revenue.toFixed(2)}`} color="bg-green-50" textColor="text-green-600" />
        </View>
      </View>
    </ScrollView>
  );
}

function StatCard({
  label,
  value,
  color,
  textColor,
}: {
  label: string;
  value: string | number;
  color: string;
  textColor: string;
}) {
  return (
    <View className={`${color} rounded-2xl p-4 flex-1 min-w-[140px]`}>
      <Text className={`text-2xl font-bold ${textColor}`}>{value}</Text>
      <Text className="text-sm text-gray-500 mt-1">{label}</Text>
    </View>
  );
}
