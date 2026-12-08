module.exports = function (api) {
  api.cache(true);
  return {
    // babel-preset-expo auto-adds react-native-worklets/plugin (Reanimated 4)
    // when react-native-worklets is installed, so it must not be listed manually.
    presets: ['babel-preset-expo'],
  };
};
