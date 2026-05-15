import { useState, useRef } from 'react';
import { View, Text, TouchableOpacity, Alert, StyleSheet } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import Animated, { useSharedValue, useAnimatedStyle, withRepeat, withTiming, withSequence } from 'react-native-reanimated';
import { supabase } from '@/lib/supabase';

type ScanState = 'idle' | 'scanning' | 'processing' | 'success' | 'error';

export default function PickupScreen() {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanState, setScanState] = useState<ScanState>('idle');
  const [lastScanned, setLastScanned] = useState<string | null>(null);
  const processingRef = useRef(false);

  const pulseOpacity = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ opacity: pulseOpacity.value }));

  function startScanning() {
    setScanState('scanning');
    pulseOpacity.value = withRepeat(
      withSequence(withTiming(0.4, { duration: 700 }), withTiming(1, { duration: 700 })),
      -1,
      false
    );
  }

  async function handleBarCodeScanned({ data }: { data: string }) {
    if (processingRef.current || data === lastScanned) return;
    processingRef.current = true;
    setScanState('processing');
    setLastScanned(data);

    try {
      const { data: claim, error } = await supabase
        .from('claims')
        .select('id, status, customer_id, drop:drops(title, store_id)')
        .eq('qr_code', data)
        .single();

      if (error || !claim) {
        setScanState('error');
        Alert.alert('Invalid QR', 'This QR code is not recognised.', [
          { text: 'Scan again', onPress: () => { setScanState('scanning'); processingRef.current = false; setLastScanned(null); } },
        ]);
        return;
      }

      if (claim.status !== 'paid' && claim.status !== 'ready') {
        setScanState('error');
        Alert.alert(
          'Cannot mark as picked up',
          `This claim has status: ${claim.status}`,
          [{ text: 'OK', onPress: () => { setScanState('scanning'); processingRef.current = false; setLastScanned(null); } }]
        );
        return;
      }

      const { error: updateError } = await supabase
        .from('claims')
        .update({ status: 'picked_up', picked_up_at: new Date().toISOString() })
        .eq('id', claim.id);

      if (updateError) throw updateError;

      setScanState('success');
      Alert.alert(
        'Pickup confirmed!',
        `${(claim.drop as any)?.title ?? 'Drop'} has been marked as picked up.`,
        [{ text: 'Scan next', onPress: () => { setScanState('scanning'); processingRef.current = false; setLastScanned(null); } }]
      );
    } catch {
      setScanState('error');
      Alert.alert('Error', 'Something went wrong. Please try again.', [
        { text: 'OK', onPress: () => { setScanState('scanning'); processingRef.current = false; setLastScanned(null); } },
      ]);
    }
  }

  if (!permission) {
    return (
      <View className="flex-1 items-center justify-center bg-gray-50">
        <Text className="text-gray-500">Loading camera permissions...</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View className="flex-1 items-center justify-center bg-gray-50 px-6">
        <Text className="text-4xl mb-4">📷</Text>
        <Text className="text-xl font-bold text-gray-900 mb-2 text-center">Camera access needed</Text>
        <Text className="text-gray-500 text-center mb-6">
          Allow camera access to scan customer QR codes for pickup confirmation.
        </Text>
        <TouchableOpacity
          className="bg-indigo-600 rounded-xl px-6 py-3"
          onPress={requestPermission}
        >
          <Text className="text-white font-semibold">Allow camera</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-black">
      <View className="bg-white px-6 pt-14 pb-4">
        <Text className="text-2xl font-bold text-gray-900">Scan QR Code</Text>
        <Text className="text-sm text-gray-500 mt-1">Confirm customer pickup</Text>
      </View>

      {scanState === 'idle' ? (
        <View className="flex-1 items-center justify-center bg-gray-900 px-6">
          <Text className="text-6xl mb-6">📷</Text>
          <Text className="text-white text-xl font-bold mb-2 text-center">Ready to scan</Text>
          <Text className="text-gray-400 text-center mb-8">
            Tap the button below to start scanning customer QR codes
          </Text>
          <TouchableOpacity
            className="bg-indigo-600 rounded-2xl px-8 py-4"
            onPress={startScanning}
          >
            <Text className="text-white font-bold text-base">Start scanning</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View className="flex-1">
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={scanState === 'scanning' ? handleBarCodeScanned : undefined}
          />

          {/* Viewfinder overlay */}
          <View className="flex-1 items-center justify-center">
            <Animated.View
              style={[animatedStyle]}
              className="w-64 h-64 border-2 border-white rounded-3xl"
            />
            <Text className="text-white mt-6 text-base font-medium">
              {scanState === 'processing' ? 'Processing...' : 'Align QR code within the frame'}
            </Text>
          </View>

          <View className="pb-10 px-6">
            <TouchableOpacity
              className="bg-white/20 rounded-2xl py-4 items-center"
              onPress={() => setScanState('idle')}
            >
              <Text className="text-white font-semibold">Stop scanning</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}
