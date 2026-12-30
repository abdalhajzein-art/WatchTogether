import {
  BottomTabBar,
  createBottomTabNavigator,
} from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PartySessionBar } from '@/src/components/party/PartySessionBar';
import {
  Download as DownloadIcon,
  Home as HomeIcon,
  Search as SearchIcon,
  Settings as SettingsIcon,
  SquarePlay as YoutubeIcon,
  Tv as TvIcon,
  Users as RoomsIcon,
} from 'lucide-react-native';
import { HomeScreen } from '@/src/screens/HomeScreen';
import { SearchScreen } from '@/src/screens/SearchScreen';
import { SettingsScreen } from '@/src/screens/SettingsScreen';
import { DownloadsScreen } from '@/src/screens/DownloadsScreen';
import { RoomsScreen } from '@/src/screens/RoomsScreen';
import { YouTubeScreen } from '@/src/screens/YouTubeScreen';
import { LiveTVScreen } from '@/src/screens/LiveTVScreen';
import { useLanguage } from '@/src/i18n';

export type MainTabParamList = {
  Home: undefined;
  Search: undefined;
  YouTube: undefined;
  LiveTV: undefined;
  Rooms: undefined;
  Downloads: undefined;
  Settings: undefined;
};

const Tab = createBottomTabNavigator<MainTabParamList>();

export const TabNavigator = () => {
  const { tt } = useLanguage();
  // Android 15+ draws the app edge-to-edge BEHIND the system navigation
  // bar; a fixed-height tab bar would sit under the system nav buttons.
  // The bar grows by the real bottom inset so the tabs always clear it.
  const insets = useSafeAreaInsets();
  return (
    <Tab.Navigator
      tabBar={(props) => (
        <>
          <PartySessionBar placement="tabs" />
          <BottomTabBar {...props} />
        </>
      )}
      screenOptions={{
        headerShown: false,
        // v4.8.0 (audit) — seven tabs on a small phone squeezed both the
        // touch targets and the labels; font scaling made it worse. Fixed
        // label metrics + a fixed 62px bar + tighter item padding keep all
        // seven reachable, and the bar hides while the keyboard is up.
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: '#E50914',
        tabBarInactiveTintColor: '#8c8c8c',
        tabBarAllowFontScaling: false,
        tabBarLabelStyle: {
          fontSize: 10,
          fontWeight: '600',
          marginTop: 1,
        },
        tabBarItemStyle: {
          paddingHorizontal: 1,
          paddingVertical: 4,
        },
        // 62px bar + the system navigation-bar inset (edge-to-edge fix).
        tabBarStyle: {
          backgroundColor: '#050505',
          borderTopColor: '#1f1f1f',
          borderTopWidth: 1,
          height: 62 + insets.bottom,
          paddingBottom: 6 + insets.bottom,
          paddingTop: 4,
        },
      }}
    >
      <Tab.Screen
        name="Home"
        component={HomeScreen}
        options={{
          tabBarLabel: tt('tabs.home'),
          tabBarIcon: ({ color, size }) => <HomeIcon color={color} size={size} />,
        }}
      />
      <Tab.Screen
        name="Search"
        component={SearchScreen}
        options={{
          tabBarLabel: tt('tabs.search'),
          tabBarIcon: ({ color, size }) => (
            <SearchIcon color={color} size={size} />
          ),
        }}
      />
      {/* v4.5.0 — the YouTube tab: search + trending on the NewPipe
          engine, one tap from solo play or a synced room. */}
      <Tab.Screen
        name="YouTube"
        component={YouTubeScreen}
        options={{
          tabBarLabel: tt('tabs.youtube'),
          tabBarIcon: ({ color, size }) => (
            <YoutubeIcon color={color} size={size} />
          ),
        }}
      />
      {/* v4.6.0 — the Live TV tab: free-to-air channels by country on the
          public iptv-org index, solo live play or a synced room whose
          host switches channels from inside the room. */}
      <Tab.Screen
        name="LiveTV"
        component={LiveTVScreen}
        options={{
          tabBarLabel: tt('tabs.tv'),
          tabBarIcon: ({ color, size }) => (
            <TvIcon color={color} size={size} />
          ),
        }}
      />
      <Tab.Screen
        name="Rooms"
        component={RoomsScreen}
        options={{
          tabBarLabel: tt('tabs.rooms'),
          tabBarIcon: ({ color, size }) => (
            <RoomsIcon color={color} size={size} />
          ),
        }}
      />
      <Tab.Screen
        name="Downloads"
        component={DownloadsScreen}
        options={{
          tabBarLabel: tt('tabs.downloads'),
          tabBarIcon: ({ color, size }) => (
            <DownloadIcon color={color} size={size} />
          ),
        }}
      />
      <Tab.Screen
        name="Settings"
        component={SettingsScreen}
        options={{
          tabBarLabel: tt('tabs.settings'),
          tabBarIcon: ({ color, size }) => (
            <SettingsIcon color={color} size={size} />
          ),
        }}
      />
    </Tab.Navigator>
  );
};
