const jwt = require('jsonwebtoken');
const axios = require('axios');
const User = require('../models/User');

const MICROSOFT_SCOPE = 'offline_access Files.ReadWrite User.Read';
const ROOT_FOLDER_NAME = 'LMS Portal';
const SUBMISSIONS_FOLDER_NAME = 'Student Submissions';

function requireMicrosoftEnv() {
  const required = [
    'MICROSOFT_CLIENT_ID',
    'MICROSOFT_CLIENT_SECRET',
    'MICROSOFT_REDIRECT_URI',
    'MICROSOFT_TENANT_ID'
  ];

  for (const key of required) {
    if (!process.env[key]) {
      throw new Error(`Missing required Microsoft environment variable: ${key}`);
    }
  }
}

function getMicrosoftAuthorityBase() {
  requireMicrosoftEnv();
  return `https://login.microsoftonline.com/${process.env.MICROSOFT_TENANT_ID}`;
}

function createMicrosoftAuthUrl(userId) {
  const state = jwt.sign(
    { userId, purpose: 'microsoft-onedrive-connect' },
    process.env.JWT_SECRET || 'super_secret_jwt_key_here',
    { expiresIn: '15m' }
  );

  const params = new URLSearchParams({
    client_id: process.env.MICROSOFT_CLIENT_ID,
    response_type: 'code',
    redirect_uri: process.env.MICROSOFT_REDIRECT_URI,
    response_mode: 'query',
    scope: MICROSOFT_SCOPE,
    state
  });

  return `${getMicrosoftAuthorityBase()}/oauth2/v2.0/authorize?${params.toString()}`;
}

function verifyOAuthState(state) {
  return jwt.verify(
    state,
    process.env.JWT_SECRET || 'super_secret_jwt_key_here'
  );
}

async function exchangeMicrosoftToken(params) {
  const tokenUrl = `${getMicrosoftAuthorityBase()}/oauth2/v2.0/token`;
  const body = new URLSearchParams({
    client_id: process.env.MICROSOFT_CLIENT_ID,
    client_secret: process.env.MICROSOFT_CLIENT_SECRET,
    redirect_uri: process.env.MICROSOFT_REDIRECT_URI,
    scope: MICROSOFT_SCOPE,
    ...params
  });

  const response = await axios.post(tokenUrl, body.toString(), {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    }
  });

  return response.data;
}

async function saveOneDriveConnection(code, state) {
  const decoded = verifyOAuthState(state);
  const user = await User.findById(decoded.userId);

  if (!user || user.role !== 'faculty') {
    throw new Error('Faculty account not found for OneDrive connection');
  }

  const tokens = await exchangeMicrosoftToken({
    grant_type: 'authorization_code',
    code
  });

  user.oneDrive = {
    connected: true,
    accessToken: tokens.access_token || user.oneDrive?.accessToken,
    refreshToken: tokens.refresh_token || user.oneDrive?.refreshToken,
    connectedAt: new Date()
  };

  if (!user.selectedStorage) {
    user.selectedStorage = 'onedrive';
  }

  await user.save();
  return user;
}

async function refreshOneDriveToken(user) {
  if (!user?.oneDrive?.refreshToken) {
    throw new Error('OneDrive is not connected for this faculty account');
  }

  const tokens = await exchangeMicrosoftToken({
    grant_type: 'refresh_token',
    refresh_token: user.oneDrive.refreshToken
  });

  await User.findByIdAndUpdate(user._id, {
    $set: {
      'oneDrive.connected': true,
      'oneDrive.accessToken': tokens.access_token,
      'oneDrive.refreshToken': tokens.refresh_token || user.oneDrive.refreshToken,
      'oneDrive.connectedAt': new Date()
    }
  });

  user.oneDrive.accessToken = tokens.access_token;
  user.oneDrive.refreshToken = tokens.refresh_token || user.oneDrive.refreshToken;
  return user.oneDrive.accessToken;
}

async function getValidOneDriveAccessToken(user) {
  if (!user?.oneDrive?.connected) {
    throw new Error('OneDrive is not connected for this faculty account');
  }

  if (user.oneDrive.accessToken) {
    return user.oneDrive.accessToken;
  }

  return refreshOneDriveToken(user);
}

function sanitizeName(name) {
  return name.replace(/[<>:"/\\|?*#%&{}~]+/g, '_').trim();
}

function buildSubmissionFolderPath({ assignmentName, studentFolderName }) {
  return [
    ROOT_FOLDER_NAME,
    SUBMISSIONS_FOLDER_NAME,
    sanitizeName(assignmentName),
    sanitizeName(studentFolderName)
  ].join('/');
}

async function uploadFileToOneDrive({ user, folderPath, fileName, buffer, contentType }) {
  let accessToken = await getValidOneDriveAccessToken(user);
  const safeFileName = sanitizeName(fileName);
  const encodedSegments = folderPath
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment));
  const encodedFileName = encodeURIComponent(safeFileName);
  const uploadUrl = `https://graph.microsoft.com/v1.0/me/drive/root:/${encodedSegments.join('/')}/${encodedFileName}:/content`;

  try {
    const response = await axios.put(uploadUrl, buffer, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': contentType
      }
    });

    return {
      key: response.data.id,
      url: response.data['@microsoft.graph.downloadUrl'] || response.data.webUrl,
      previewUrl: response.data.webUrl,
      viewUrl: response.data.webUrl
    };
  } catch (error) {
    if (error.response?.status === 401) {
      accessToken = await refreshOneDriveToken(user);
      const retryResponse = await axios.put(uploadUrl, buffer, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': contentType
        }
      });

      return {
        key: retryResponse.data.id,
        url: retryResponse.data['@microsoft.graph.downloadUrl'] || retryResponse.data.webUrl,
        previewUrl: retryResponse.data.webUrl,
        viewUrl: retryResponse.data.webUrl
      };
    }

    throw error;
  }
}

module.exports = {
  buildSubmissionFolderPath,
  createMicrosoftAuthUrl,
  saveOneDriveConnection,
  uploadFileToOneDrive
};
