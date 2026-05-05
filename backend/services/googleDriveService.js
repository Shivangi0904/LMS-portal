const jwt = require('jsonwebtoken');
const { Readable } = require('stream');
const { google } = require('googleapis');
const User = require('../models/User');

const GOOGLE_SCOPE = ['https://www.googleapis.com/auth/drive.file'];
const ROOT_FOLDER_NAME = 'LMS Portal';
const SUBMISSIONS_FOLDER_NAME = 'Student Submissions';

function requireGoogleEnv() {
  const required = [
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'GOOGLE_DRIVE_REDIRECT_URI'
  ];

  for (const key of required) {
    if (!process.env[key]) {
      throw new Error(`Missing required Google Drive environment variable: ${key}`);
    }
  }
}

function createGoogleOAuthClient() {
  requireGoogleEnv();

  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_DRIVE_REDIRECT_URI
  );
}

function createGoogleDriveAuthUrl(userId) {
  const oauth2Client = createGoogleOAuthClient();
  const state = jwt.sign(
    { userId, purpose: 'google-drive-connect' },
    process.env.JWT_SECRET || 'super_secret_jwt_key_here',
    { expiresIn: '15m' }
  );

  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: GOOGLE_SCOPE,
    state
  });
}

function verifyOAuthState(state) {
  return jwt.verify(
    state,
    process.env.JWT_SECRET || 'super_secret_jwt_key_here'
  );
}

async function saveGoogleDriveConnection(code, state) {
  const decoded = verifyOAuthState(state);
  const user = await User.findById(decoded.userId);

  if (!user || user.role !== 'faculty') {
    throw new Error('Faculty account not found for Google Drive connection');
  }

  const oauth2Client = createGoogleOAuthClient();
  const { tokens } = await oauth2Client.getToken(code);

  user.googleDrive = {
    connected: true,
    accessToken: tokens.access_token || user.googleDrive?.accessToken,
    refreshToken: tokens.refresh_token || user.googleDrive?.refreshToken,
    folderId: user.googleDrive?.folderId,
    connectedAt: new Date()
  };

  if (!user.selectedStorage) {
    user.selectedStorage = 'google';
  }

  await user.save();
  return user;
}

async function getAuthorizedGoogleDrive(user) {
  if (!user?.googleDrive?.connected || !user.googleDrive.refreshToken) {
    throw new Error('Google Drive is not connected for this faculty account');
  }

  const oauth2Client = createGoogleOAuthClient();
  oauth2Client.setCredentials({
    access_token: user.googleDrive.accessToken,
    refresh_token: user.googleDrive.refreshToken
  });

  oauth2Client.on('tokens', async (tokens) => {
    const nextAccessToken = tokens.access_token || user.googleDrive?.accessToken;
    const nextRefreshToken = tokens.refresh_token || user.googleDrive?.refreshToken;

    await User.findByIdAndUpdate(user._id, {
      $set: {
        'googleDrive.connected': true,
        'googleDrive.accessToken': nextAccessToken,
        'googleDrive.refreshToken': nextRefreshToken,
        'googleDrive.connectedAt': new Date()
      }
    });
  });

  return google.drive({ version: 'v3', auth: oauth2Client });
}

function sanitizeName(name) {
  return name.replace(/[<>:"/\\|?*]+/g, '_').trim();
}

async function findGoogleFolder(drive, parentId, folderName) {
  const escapedFolderName = folderName.replace(/'/g, "\\'");
  const parentClause = parentId ? `'${parentId}' in parents and ` : '';
  const result = await drive.files.list({
    q: `${parentClause}name = '${escapedFolderName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
    fields: 'files(id, name)',
    spaces: 'drive',
    pageSize: 1
  });

  return result.data.files?.[0] || null;
}

async function ensureGoogleFolder(drive, folderName, parentId) {
  const existingFolder = await findGoogleFolder(drive, parentId, folderName);
  if (existingFolder) {
    return existingFolder.id;
  }

  const createdFolder = await drive.files.create({
    requestBody: {
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: parentId ? [parentId] : undefined
    },
    fields: 'id'
  });

  return createdFolder.data.id;
}

async function ensureGoogleSubmissionFolder({ user, assignmentName, studentFolderName }) {
  const drive = await getAuthorizedGoogleDrive(user);
  const rootFolderId = await ensureGoogleFolder(drive, ROOT_FOLDER_NAME);
  const submissionsFolderId = await ensureGoogleFolder(drive, SUBMISSIONS_FOLDER_NAME, rootFolderId);
  const assignmentFolderId = await ensureGoogleFolder(drive, sanitizeName(assignmentName), submissionsFolderId);
  const studentSubmissionFolderId = await ensureGoogleFolder(drive, sanitizeName(studentFolderName), assignmentFolderId);

  await User.findByIdAndUpdate(user._id, {
    $set: {
      'googleDrive.folderId': submissionsFolderId,
      'googleDrive.connected': true
    }
  });

  return {
    drive,
    folderId: studentSubmissionFolderId
  };
}

async function uploadFileToGoogleDrive({ drive, folderId, fileName, mimeType, buffer }) {
  const safeName = sanitizeName(fileName);
  const driveFile = await drive.files.create({
    requestBody: {
      name: safeName,
      parents: [folderId]
    },
    media: {
      mimeType,
      body: Readable.from(buffer)
    },
    fields: 'id, webViewLink, webContentLink'
  });

  const fileId = driveFile.data.id;
  await drive.permissions.create({
    fileId,
    requestBody: {
      role: 'reader',
      type: 'anyone'
    }
  });

  return {
    key: fileId,
    url: driveFile.data.webContentLink || `https://drive.google.com/uc?export=download&id=${fileId}`,
    previewUrl: `https://drive.google.com/thumbnail?id=${fileId}&sz=w1600`,
    viewUrl: driveFile.data.webViewLink || `https://drive.google.com/file/d/${fileId}/view`
  };
}

module.exports = {
  createGoogleDriveAuthUrl,
  ensureGoogleSubmissionFolder,
  saveGoogleDriveConnection,
  uploadFileToGoogleDrive
};
